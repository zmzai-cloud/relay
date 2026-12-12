import type { PaymentMethod, PaymentProviderId, WalletOrderDocument } from "@/providers/database/mongodb/models/wallet-order";
import type { WalletProduct } from "@/providers/billing/wallet-products";

export class PaymentConfigError extends Error {}
export class CheckoutError extends Error {}

export interface CreateOrderInput {
  userId: string;
  product: WalletProduct;
  paymentMethod: PaymentMethod;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  createOrder(input: CreateOrderInput): Promise<{ order: WalletOrderDocument; checkoutUrl?: string }>;
}
