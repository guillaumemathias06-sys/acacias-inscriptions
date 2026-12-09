// Configuration centralisée. Aucun secret n'est exposé au navigateur (pas de NEXT_PUBLIC_ pour les secrets).
function num(name: string, def: number) {
  const v = process.env[name];
  return v ? Number(v) : def;
}
export const config = {
  appUrl: (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  isProd: process.env.NODE_ENV === "production",
  appSecret: process.env.APP_SECRET ?? "",
  paymentProvider: (process.env.PAYMENT_PROVIDER ?? "none") as "stripe" | "simulation" | "none",
  allowSimulation:
    process.env.PAYMENT_PROVIDER === "simulation" &&
    (process.env.NODE_ENV !== "production" || process.env.ALLOW_SIMULATION_IN_PROD === "true"),
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  emailProvider: (process.env.EMAIL_PROVIDER ?? "outbox") as "outbox" | "smtp",
  smtpUrl: process.env.SMTP_URL ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "Les Acacias <no-reply@example.invalid>",
  clubContactEmail: process.env.CLUB_CONTACT_EMAIL ?? "",
  holdMinutes: Math.max(30, num("HOLD_MINUTES", 35)), // Stripe Checkout impose ≥ 30 min
  paymentLinkDays: num("PAYMENT_LINK_DAYS", 7),
  offlinePaymentDays: num("OFFLINE_PAYMENT_DAYS", 7), // place réservée en attendant un règlement au club
  offlinePaymentInstructions: process.env.OFFLINE_PAYMENT_INSTRUCTIONS ?? "Règlement à l'accueil du club (chèque, espèces) ou par virement. La place est confirmée à réception du paiement.",
  waitlistOfferHours: num("WAITLIST_OFFER_HOURS", 48),
  overdueGraceDays: num("OVERDUE_GRACE_DAYS", 3),
  maxInstallmentAttempts: num("MAX_INSTALLMENT_ATTEMPTS", 3),
  cronSecret: process.env.CRON_SECRET ?? "",
  apiReadToken: process.env.API_READ_TOKEN ?? "",
  timezone: "Europe/Paris",
};

export function assertServerConfig() {
  if (!config.appSecret || config.appSecret.length < 32) {
    throw new Error("APP_SECRET manquant ou trop court (≥ 32 caractères).");
  }
}
