import Stripe from "stripe";
import { config } from "../env";
import type { PaymentProvider } from "./provider";

let client: Stripe | null = null;
export function stripeClient() {
  client ??= new Stripe(config.stripeSecretKey, { maxNetworkRetries: 2 });
  return client;
}

/**
 * Intégration serveur Stripe Checkout.
 * - Moyens de paiement limités à la carte : aucun moyen différé/fractionné (Klarna, etc.) ne peut
 *   contourner la règle « stage payé en une fois ».
 * - Échéancier : 1re échéance via Checkout avec setup_future_usage=off_session (consentement +
 *   authentification forte), échéances suivantes via PaymentIntent off_session.
 */
export function stripeProvider(): PaymentProvider {
  const stripe = stripeClient();
  return {
    name: "stripe",
    async createCheckout(r) {
      const metadata = { orderId: r.orderId, registrationId: r.registrationId, installmentId: r.installmentId ?? "" };
      const s = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: r.amountCents, product_data: { name: r.description } } }],
          ...(r.existingCustomerId ? { customer: r.existingCustomerId } : { customer_email: r.customerEmail, customer_creation: r.saveForFuture ? "always" : "if_required" }),
          payment_intent_data: {
            metadata,
            description: r.description,
            ...(r.saveForFuture ? { setup_future_usage: "off_session" as const } : {}),
          },
          metadata,
          client_reference_id: r.orderId,
          expires_at: Math.floor(r.expiresAt.getTime() / 1000),
          success_url: r.successUrl,
          cancel_url: r.cancelUrl,
          locale: "fr",
        },
        { idempotencyKey: `checkout-${r.orderId}-${r.installmentId ?? "first"}-${r.expiresAt.getTime()}` },
      );
      return { id: s.id, url: s.url! };
    },
    async expireCheckout(id) {
      try {
        await stripe.checkout.sessions.expire(id);
      } catch {
        /* déjà expirée ou terminée */
      }
    },
    async chargeOffSession(r) {
      try {
        const pi = await stripe.paymentIntents.create(
          {
            amount: r.amountCents,
            currency: "eur",
            customer: r.customerId,
            payment_method: r.paymentMethodId,
            off_session: true,
            confirm: true,
            description: r.description,
            metadata: { orderId: r.orderId, registrationId: r.registrationId, installmentId: r.installmentId },
          },
          { idempotencyKey: r.idempotencyKey },
        );
        if (pi.status === "succeeded") return { status: "succeeded", paymentIntentId: pi.id };
        if (pi.status === "requires_action") return { status: "requires_action", paymentIntentId: pi.id, error: "Authentification requise" };
        return { status: "failed", paymentIntentId: pi.id, error: `Statut ${pi.status}` };
      } catch (e) {
        const err = e as Stripe.errors.StripeError;
        const piId = (err.raw as { payment_intent?: { id?: string } } | undefined)?.payment_intent?.id ?? null;
        if (err.code === "authentication_required") return { status: "requires_action", paymentIntentId: piId, error: "Authentification requise" };
        return { status: "failed", paymentIntentId: piId, error: err.message ?? "Paiement refusé" };
      }
    },
    async refund(r) {
      const rf = await stripe.refunds.create({ payment_intent: r.paymentRef, amount: r.amountCents }, { idempotencyKey: r.idempotencyKey });
      return { id: rf.id, status: rf.status === "succeeded" ? "succeeded" : rf.status === "failed" ? "failed" : "pending" };
    },
  };
}
