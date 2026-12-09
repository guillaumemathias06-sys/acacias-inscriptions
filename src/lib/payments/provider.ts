import { config } from "../env";
import { HttpError } from "../errors";

export type CheckoutRequest = {
  orderId: string;
  registrationId: string;
  installmentId?: string | null;
  amountCents: number;
  description: string;
  customerEmail: string;
  saveForFuture: boolean; // échéancier : enregistre le moyen de paiement pour les prélèvements suivants
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
  existingCustomerId?: string | null;
};
export type ChargeResult =
  | { status: "succeeded"; paymentIntentId: string }
  | { status: "requires_action"; paymentIntentId: string | null; error: string }
  | { status: "failed"; paymentIntentId: string | null; error: string };

export interface PaymentProvider {
  name: "stripe" | "simulation";
  createCheckout(r: CheckoutRequest): Promise<{ id: string; url: string }>;
  expireCheckout(id: string): Promise<void>;
  chargeOffSession(r: { installmentId: string; orderId: string; registrationId: string; amountCents: number; customerId: string; paymentMethodId: string; idempotencyKey: string; description: string }): Promise<ChargeResult>;
  refund(r: { paymentRef: string; amountCents: number; idempotencyKey: string }): Promise<{ id: string; status: "succeeded" | "pending" | "failed" }>;
}

export async function getProvider(): Promise<PaymentProvider> {
  if (config.paymentProvider === "stripe") {
    if (!config.stripeSecretKey) throw new HttpError(503, "Paiement en ligne non configuré (clé Stripe manquante).", "PAYMENT_NOT_CONFIGURED");
    const { stripeProvider } = await import("./stripe");
    return stripeProvider();
  }
  if (config.allowSimulation) {
    const { simulationProvider } = await import("./simulation");
    return simulationProvider;
  }
  throw new HttpError(503, "Paiement en ligne non configuré.", "PAYMENT_NOT_CONFIGURED");
}
