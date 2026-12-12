import { model, models, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

export const walletOrderStatuses = ["pending", "processing", "failed", "submitted", "paid", "completed", "rejected", "expired", "refunding", "refunded"] as const;
export type WalletOrderStatus = (typeof walletOrderStatuses)[number];
export const paymentMethods = ["wechat", "alipay", "stripe"] as const;
export type PaymentMethod = (typeof paymentMethods)[number];
export const paymentProviders = ["manual", "epay", "stripe"] as const;
export type PaymentProviderId = (typeof paymentProviders)[number];

export interface WalletOrderRecord {
  orderNo: string;
  userId: Types.ObjectId;
  productId: string;
  productName: string;
  creditMicros: number;
  paymentAmountFen: number;
  paymentMethod: PaymentMethod;
  paymentProvider: PaymentProviderId;
  checkoutSessionId?: string;
  providerTransactionId?: string;
  status: WalletOrderStatus;
  expiresAt: Date;
  /** 申请码：用户发给管理员的凭据，管理员凭码在后台定位订单核销 */
  claimKey?: string | null;
  payerName: string | null;
  screenshotUrl: string | null;
  paymentNote: string | null;
  submittedAt: Date | null;
  paidAt: Date | null;
  completedAt: Date | null;
  reviewedAt: Date | null;
  reviewedBy: Types.ObjectId | null;
  reviewNote: string | null;
  fulfillmentId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<WalletOrderRecord>({
  orderNo: { type: String, required: true, trim: true, unique: true, maxlength: 40 },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  productId: { type: String, required: true, trim: true, maxlength: 80 },
  productName: { type: String, required: true, trim: true, maxlength: 120 },
  creditMicros: { type: Number, required: true, min: 1 },
  paymentAmountFen: { type: Number, required: true, min: 1 },
  paymentMethod: { type: String, enum: paymentMethods, required: true },
  paymentProvider: { type: String, enum: paymentProviders, required: true, default: "manual" },
  checkoutSessionId: { type: String, maxlength: 255 },
  providerTransactionId: { type: String, maxlength: 255 },
  status: { type: String, enum: walletOrderStatuses, required: true, default: "pending", index: true },
  expiresAt: { type: Date, required: true, index: true },
  claimKey: { type: String, maxlength: 16, set: (key: string | null) => key ?? undefined },
  payerName: { type: String, default: null, maxlength: 100 },
  screenshotUrl: { type: String, default: null, maxlength: 2000 },
  paymentNote: { type: String, default: null, maxlength: 500 },
  submittedAt: { type: Date, default: null },
  paidAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reviewNote: { type: String, default: null, maxlength: 500 },
  fulfillmentId: { type: String, default: null, maxlength: 120 },
}, { strict: "throw", timestamps: true });

schema.index({ userId: 1, createdAt: -1 });
schema.index({ status: 1, createdAt: -1 });
// sparse 只跳过缺失字段，在线订单必须省略申请码，不能写入 null。
schema.index({ claimKey: 1 }, { unique: true, sparse: true });
schema.index({ paymentProvider: 1, providerTransactionId: 1 }, {
  unique: true,
  partialFilterExpression: { providerTransactionId: { $type: "string" } },
});

export const WalletOrderModel =
  (models.WalletOrder as Model<WalletOrderRecord> | undefined) ?? model<WalletOrderRecord>("WalletOrder", schema);
export type WalletOrderDocument = HydratedDocument<WalletOrderRecord>;
