import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { config } from "../env";
import { HttpError } from "../errors";
import { applyPaymentSucceeded } from "./ledger";
import { claimEvent, finishEvent } from "./webhook";

/**
 * Équivalent « webhook » du prestataire de simulation. Passe par le même grand livre que Stripe.
 * Le providerRef est déterministe (commande + échéance) : un double clic ne crée pas deux encaissements.
 */
export async function completeSimulatedCheckout(opts: { orderId: string; installmentId?: string | null; paymentMethod: "sim_pm_ok" | "sim_pm_decline" | "sim_pm_auth"; eventId: string }) {
  if (!config.allowSimulation) throw new HttpError(403, "Simulation désactivée.");
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, opts.orderId));
  if (!order) throw new HttpError(404, "Commande introuvable.");
  if (order.status === "cancelled" || order.status === "expired") {
    // Paiement après expiration : accepté par le prestataire, traité comme exception côté club
  }
  let amount = order.totalCents;
  if (opts.installmentId) {
    const [inst] = await db.select().from(schema.installments).where(eq(schema.installments.id, opts.installmentId));
    if (!inst) throw new HttpError(404, "Échéance introuvable.");
    amount = inst.amountCents;
  } else if (order.paymentMode === "INSTALLMENTS") {
    const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, order.registrationId));
    amount = (reg.snapshot as { quote: { schedule: { amountCents: number }[] } }).quote.schedule[0].amountCents;
  }
  const claim = await claimEvent("simulation", opts.eventId, "checkout.completed", opts);
  if (!claim) return { duplicate: true };
  const res = await applyPaymentSucceeded({
    provider: "simulation", providerRef: `sim_pi_${opts.orderId}_${opts.installmentId ?? "first"}`, orderId: opts.orderId,
    installmentId: opts.installmentId ?? null, amountCents: amount, method: "SIMULATION",
    customerId: "sim_cus_" + order.householdId, paymentMethodId: opts.paymentMethod,
  });
  await finishEvent(claim, "processed");
  return res;
}
