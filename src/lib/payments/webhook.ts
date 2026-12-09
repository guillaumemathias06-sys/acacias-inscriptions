import type Stripe from "stripe";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { applyDispute, applyInstallmentFailed, applyPaymentSucceeded, applyProviderRefund } from "./ledger";
import { stripeClient } from "./stripe";

/** Enregistre l'événement (unicité provider + id) ; retourne false si déjà traité. */
export async function claimEvent(provider: string, externalId: string, type: string, payload: unknown) {
  const [row] = await db.insert(schema.integrationEvents).values({ provider, externalId, type, payload: payload as never }).onConflictDoNothing().returning();
  if (row) return row.id;
  const [existing] = await db.select().from(schema.integrationEvents).where(eq(schema.integrationEvents.externalId, externalId));
  if (existing && existing.status === "failed") return existing.id; // retraitement autorisé après échec
  return null;
}
export async function finishEvent(id: string, status: "processed" | "ignored" | "failed", error?: string) {
  await db.update(schema.integrationEvents).set({ status, error: error ?? null, processedAt: new Date() }).where(eq(schema.integrationEvents.id, id));
}

/** Traitement des webhooks Stripe (signature vérifiée en amont). Idempotent et tolérant au désordre. */
export async function processStripeEvent(event: Stripe.Event) {
  const claim = await claimEvent("stripe", event.id, event.type, event);
  if (!claim) return "duplicate";
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.payment_status !== "paid") return finishEvent(claim, "ignored").then(() => "pending");
        const piId = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
        const pi = piId ? await stripeClient().paymentIntents.retrieve(piId) : null;
        await applyPaymentSucceeded({
          provider: "stripe", providerRef: piId ?? s.id, orderId: s.metadata!.orderId, installmentId: s.metadata?.installmentId || null,
          amountCents: s.amount_total ?? 0, method: "CARD",
          customerId: typeof s.customer === "string" ? s.customer : s.customer?.id ?? null,
          paymentMethodId: !pi?.payment_method ? null : typeof pi.payment_method === "string" ? pi.payment_method : pi.payment_method.id,
        });
        break;
      }
      case "payment_intent.succeeded": {
        const pi = event.data.object as Stripe.PaymentIntent;
        if (!pi.metadata?.orderId) return finishEvent(claim, "ignored").then(() => "ignored");
        const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, pi.metadata.orderId));
        // Pour un 1er paiement d'échéancier, attendre checkout.session.completed (moyen de paiement à enregistrer)
        if (order?.paymentMode === "INSTALLMENTS" && !pi.metadata.installmentId) return finishEvent(claim, "ignored").then(() => "ignored");
        await applyPaymentSucceeded({
          provider: "stripe", providerRef: pi.id, orderId: pi.metadata.orderId, installmentId: pi.metadata.installmentId || null,
          amountCents: pi.amount_received, method: "CARD",
        });
        break;
      }
      case "payment_intent.payment_failed": {
        const pi = event.data.object as Stripe.PaymentIntent;
        if (pi.metadata?.installmentId) {
          const requiresAction = pi.last_payment_error?.code === "authentication_required";
          await applyInstallmentFailed(pi.metadata.installmentId, pi.last_payment_error?.message ?? "Paiement refusé", requiresAction, pi.id);
        }
        break;
      }
      case "charge.refunded": {
        const ch = event.data.object as Stripe.Charge;
        const piId = typeof ch.payment_intent === "string" ? ch.payment_intent : ch.payment_intent?.id;
        const refunds = await stripeClient().refunds.list({ charge: ch.id, limit: 100 });
        for (const rf of refunds.data) {
          if (!piId) continue;
          await applyProviderRefund({ paymentRef: piId, refundRef: rf.id, amountCents: rf.amount, status: rf.status === "succeeded" ? "succeeded" : rf.status === "failed" ? "failed" : "pending" });
        }
        break;
      }
      case "charge.dispute.created":
      case "charge.dispute.closed": {
        const d = event.data.object as Stripe.Dispute;
        const piId = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id;
        if (piId) await applyDispute(piId, event.type === "charge.dispute.created" || d.status === "lost");
        break;
      }
      case "checkout.session.expired":
        // Les places sont libérées par le balayage des réservations expirées.
        break;
      default:
        await finishEvent(claim, "ignored");
        return "ignored";
    }
    await finishEvent(claim, "processed");
    return "processed";
  } catch (e) {
    await finishEvent(claim, "failed", String(e instanceof Error ? e.message : e));
    throw e;
  }
}
