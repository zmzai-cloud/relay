import { getServerEnv } from "@/config/env";
import type { PaymentProvider } from "@/providers/billing/payment/types";
import { manualProvider } from "@/providers/billing/payment/manual";

import { epayProvider, stripeProvider } from "./online";

const providers = { manual: manualProvider, epay: epayProvider, stripe: stripeProvider };

export function getPaymentProvider(): PaymentProvider {
  return providers[getServerEnv().PAYMENT_PROVIDER];
}

export { manualProvider, generateOrderNo, CLAIM_KEY_TTL_MS } from "@/providers/billing/payment/manual";
