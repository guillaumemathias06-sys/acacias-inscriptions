import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { expireHolds } from "./capacity";
import { addDays, formatDate, todayParis } from "./dates";
import { deliverEmail, queueEmail } from "./email";
import { config } from "./env";
import { enqueueJob, registerJob, runDueJobs } from "./jobs";
import { formatEuros } from "./money";
import { chargeDueInstallments, refreshOverdue, registrationContact } from "./payments/ledger";
import { expireWaitlistOffers, promoteWaitlist } from "./registration";

let registered = false;
export function registerTasks() {
  if (registered) return;
  registered = true;
  registerJob("email.send", async (p) => deliverEmail(String(p.emailId)));
  registerJob("sweep", async () => {
    const groups = await db.transaction((tx) => expireHolds(tx));
    for (const g of groups) await promoteWaitlist(g);
    await expireWaitlistOffers();
    if (config.paymentProvider !== "none") await chargeDueInstallments();
    await refreshOverdue();
    await sendInstallmentReminders();
  });
}

async function sendInstallmentReminders() {
  const target = addDays(todayParis(), 3);
  const rows = await db.select({ inst: schema.installments, order: schema.orders })
    .from(schema.installments)
    .innerJoin(schema.paymentPlans, eq(schema.paymentPlans.id, schema.installments.planId))
    .innerJoin(schema.orders, eq(schema.orders.id, schema.paymentPlans.orderId))
    .where(and(eq(schema.installments.status, "SCHEDULED"), eq(schema.installments.dueDate, target)));
  for (const { inst, order } of rows) {
    await db.transaction(async (tx) => {
      const c = await registrationContact(tx, order.registrationId);
      await queueEmail(tx, { to: c.email, template: "installment_reminder", registrationId: order.registrationId, dedupeKey: `reminder:${inst.id}`,
        data: { amount: formatEuros(inst.amountCents), date: formatDate(inst.dueDate), reference: c.reg.reference, url: `${config.appUrl}/espace/inscriptions/${order.registrationId}` } });
    });
  }
}

/** Un « tick » : planifie un balayage (au plus un toutes les 5 min) et traite les tâches dues. */
export async function tick() {
  registerTasks();
  const bucket = Math.floor(Date.now() / 300_000);
  await enqueueJob(db, "sweep", {}, { dedupeKey: `sweep:${bucket}`, maxAttempts: 1 });
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const r = await runDueJobs(20);
    total += r.claimed;
    if (r.claimed === 0) break;
  }
  await db.execute(sql`delete from jobs where status = 'done' and updated_at < now() - interval '30 days'`);
  return total;
}
