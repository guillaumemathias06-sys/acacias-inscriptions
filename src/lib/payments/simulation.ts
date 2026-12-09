import { config } from "../env";
import type { PaymentProvider } from "./provider";

/**
 * Prestataire de SIMULATION — uniquement hors production (PAYMENT_PROVIDER=simulation).
 * Aucun encaissement réel. Les écrans l'indiquent explicitement.
 * Le moyen de paiement simulé choisi détermine le résultat des prélèvements futurs :
 *   sim_pm_ok (acceptés) · sim_pm_decline (refusés) · sim_pm_auth (authentification requise)
 */
export const simulationProvider: PaymentProvider = {
  name: "simulation",
  async createCheckout(r) {
    const q = new URLSearchParams({ order: r.orderId, amount: String(r.amountCents), save: r.saveForFuture ? "1" : "0", inst: r.installmentId ?? "" });
    return { id: `sim_cs_${r.orderId}_${r.installmentId ?? "first"}_${r.expiresAt.getTime()}`, url: `${config.appUrl}/paiement/simulation?${q}` };
  },
  async expireCheckout() {},
  async chargeOffSession(r) {
    const piId = `sim_pi_${r.installmentId}_${r.idempotencyKey.split("-").pop()}`;
    if (r.paymentMethodId === "sim_pm_decline") return { status: "failed", paymentIntentId: piId, error: "Carte refusée (simulation)" };
    if (r.paymentMethodId === "sim_pm_auth") return { status: "requires_action", paymentIntentId: piId, error: "Authentification requise (simulation)" };
    return { status: "succeeded", paymentIntentId: piId };
  },
  async refund(r) {
    return { id: `sim_re_${r.idempotencyKey}`, status: "succeeded" };
  },
};
