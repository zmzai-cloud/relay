import { model, models, Schema, type Model, type Types } from "mongoose";

export interface BalanceReservationRecord {
  userId: Types.ObjectId;
  apiKeyId: Types.ObjectId | null;
  usageId: Types.ObjectId;
  retryKey?: string;
  amountMicros: number;
  status: "held" | "settled" | "released";
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<BalanceReservationRecord>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  apiKeyId: { type: Schema.Types.ObjectId, ref: "ApiKey", default: null },
  usageId: { type: Schema.Types.ObjectId, ref: "Usage", required: true, unique: true },
  retryKey: { type: String, maxlength: 64 },
  amountMicros: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ["held", "settled", "released"], required: true, default: "held" },
  expiresAt: { type: Date, required: true, index: true },
}, { strict: "throw", timestamps: true });

schema.index({ userId: 1, retryKey: 1 }, {
  unique: true, partialFilterExpression: { status: "held", retryKey: { $type: "string" } },
});

export const BalanceReservationModel =
  (models.BalanceReservation as Model<BalanceReservationRecord> | undefined) ?? model<BalanceReservationRecord>("BalanceReservation", schema);
