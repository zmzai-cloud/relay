import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { getServerEnv } from "@/config/env";
import { PaymentConfigError } from "./types";

function signedContent(params: URLSearchParams) {
  return Buffer.from([...params]
    .filter(([key, value]) => value && key !== "sign" && key !== "sign_type")
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => key + "=" + value)
    .join("&"));
}

function platformKey() {
  const { EPAY_PUBLIC_KEY, EPAY_PID } = getServerEnv();
  if (!EPAY_PUBLIC_KEY || !EPAY_PID || !/^\d+$/.test(EPAY_PID)) throw new PaymentConfigError();
  const key = createPublicKey(EPAY_PUBLIC_KEY.replace(/\\n/g, "\n"));
  if (key.asymmetricKeyType !== "rsa") throw new PaymentConfigError();
  return { key, pid: EPAY_PID };
}

interface EpayCheckout {
  orderNo: string;
  amountFen: number;
  method: "wechat" | "alipay";
  origin: string;
  returnUrl: string;
}

/** 彩虹易支付 V2。下单前同时检查验签公钥，避免收款后才发现回调无法处理。 */
export function epayCheckout(input: EpayCheckout): string {
  const { EPAY_GATEWAY, EPAY_PRIVATE_KEY } = getServerEnv();
  if (!EPAY_GATEWAY || !EPAY_PRIVATE_KEY) throw new PaymentConfigError();
  try {
    const { pid } = platformKey();
    const url = new URL(EPAY_GATEWAY);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new PaymentConfigError();
    url.pathname = url.pathname.replace(/\/+$/, "") + "/api/pay/submit";
    const privateKey = createPrivateKey(EPAY_PRIVATE_KEY.replace(/\\n/g, "\n"));
    if (privateKey.asymmetricKeyType !== "rsa") throw new PaymentConfigError();
    const params = new URLSearchParams({
      pid,
      type: input.method === "wechat" ? "wxpay" : "alipay",
      out_trade_no: input.orderNo,
      name: "充值订单 " + input.orderNo,
      money: (input.amountFen / 100).toFixed(2),
      notify_url: input.origin + "/api/payments/epay/notify",
      return_url: input.returnUrl,
      timestamp: String(Math.floor(Date.now() / 1000)),
      sign_type: "RSA",
    });
    params.set("sign", sign("sha256", signedContent(params), privateKey).toString("base64"));
    url.search = params.toString();
    return url.href;
  } catch {
    throw new PaymentConfigError();
  }
}

export function parseEpayNotification(params: URLSearchParams) {
  const { key, pid } = platformKey();
  const fields = Object.fromEntries(params);
  if (
    Object.keys(fields).length !== params.size || fields.pid !== pid ||
    fields.sign_type !== "RSA" || !fields.sign || fields.trade_status !== "TRADE_SUCCESS" ||
    !/^\d{10}$/.test(fields.timestamp) || Number(fields.timestamp) > Date.now() / 1000 + 300 ||
    !/^ZMZ[A-Z0-9]{1,37}$/.test(fields.out_trade_no) || !fields.trade_no ||
    !/^\d+(\.\d{1,2})?$/.test(fields.money) ||
    (fields.type !== "wxpay" && fields.type !== "alipay") ||
    !verify("sha256", signedContent(params), key, Buffer.from(fields.sign, "base64"))
  ) return null;

  const [yuan, fraction = ""] = fields.money.split(".");
  return {
    provider: "epay" as const,
    orderNo: fields.out_trade_no,
    transactionId: fields.trade_no,
    amountFen: Number(yuan + fraction.padEnd(2, "0")),
    paymentMethod: fields.type === "wxpay" ? "wechat" as const : "alipay" as const,
  };
}
