import { and, asc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { db, schema, type DbOrTx, type Tx } from "@/db";
import { reserveSeats } from "../capacity";
import { addDays, formatDate, todayParis } from "../dates";
import { queueEmail } from "../email";
import { HttpError } from "../errors";
import { config } from "../env";
import { formatEuros } from "../money";
import { randomToken, sha256 } from "../crypto";
import { formatted } from "../sequence";
import { audit } from "../audit";
import { getProvider } from "./provider";
import type { Quote } from "../pricing";

type Snapshot = { quote: Quote; participantName: string; offerTitle: string; contactEmail: string };

export async function registrationContact(tx: DbOrTx, registrationId: string) {
  const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId));
  const [p] = await tx.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
  const [g] = await tx.select().from(schema.guardianships).where(and(eq(schema.guardianships.participantId, p.id), eq(schema.guardianships.isPrimary, true)));
  const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  return { reg, participant: p, offer, email: g?.email ?? p.email ?? "", participantName: `${p.firstName} ${p.lastName}` };
}

/** Recalcule l'état financier d'une inscription à partir du grand livre (paiements, remboursements, échéances). */
export async function recomputeFinancialStatus(tx: DbOrTx, registrationId: string, today = todayParis()) {
  const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId));
  const r = await tx.execute<{ paid: number; refunded: number; disputed: number }>(sql`
    select
      coalesce(sum(a.amount_cents) filter (where p.status in ('SUCCEEDED','DISPUTED')), 0)::int as paid,
      coalesce((select sum(rf.amount_cents) from refunds rf join payments p2 on p2.id = rf.payment_id
                 join payment_allocations a2 on a2.payment_id = p2.id and a2.registration_id = ${registrationId}
                 where rf.status = 'succeeded'), 0)::int as refunded,
      count(*) filter (where p.status = 'DISPUTED')::int as disputed
    from payment_allocations a join payments p on p.id = a.payment_id
    where a.registration_id = ${registrationId}`);
  const { paid, refunded, disputed } = r.rows[0];
  const graceLimit = addDays(today, -config.overdueGraceDays);
  const overdue = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from installments i
    join payment_plans pl on pl.id = i.plan_id join orders o on o.id = pl.order_id
    where o.registration_id = ${registrationId}
      and i.status in ('SCHEDULED','FAILED','REQUIRES_ACTION','PROCESSING')
      and (i.due_date < ${graceLimit} or i.status in ('FAILED','REQUIRES_ACTION'))`);
  const total = reg.totalCents ?? 0;
  let status: typeof reg.financialStatus;
  if (Number(disputed) > 0) status = "DISPUTED";
  else if (refunded > 0 && refunded >= paid) status = "REFUNDED";
  else if (refunded > 0) status = "PARTIALLY_REFUNDED";
  else if (Number(overdue.rows[0].n) > 0) status = "OVERDUE";
  else if (paid > 0 && paid >= total) status = "PAID";
  else if (paid > 0) status = "PARTIALLY_PAID";
  else status = "UNPAID";
  if (status !== reg.financialStatus) {
    await tx.update(schema.registrations).set({ financialStatus: status }).where(eq(schema.registrations.id, registrationId));
  }
  return { status, paid, refunded, total, due: Math.max(0, total - paid) };
}

/** Répartit un encaissement sur les lignes de commande, dans l'ordre, sans dépasser leur montant. */
async function allocate(tx: Tx, paymentId: string, orderId: string, registrationId: string, amount: number) {
  const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).orderBy(asc(schema.orderItems.id));
  const already = await tx.execute<{ order_item_id: string; s: number }>(sql`
    select a.order_item_id, sum(a.amount_cents)::int as s from payment_allocations a
    join payments p on p.id = a.payment_id where p.order_id = ${orderId} and a.order_item_id is not null group by a.order_item_id`);
  const used = new Map(already.rows.map((r) => [r.order_item_id, Number(r.s)]));
  let left = amount;
  const rows: (typeof schema.paymentAllocations.$inferInsert)[] = [];
  for (const it of items) {
    if (left <= 0) break;
    const room = it.amountCents - (used.get(it.id) ?? 0);
    if (room <= 0) continue;
    const a = Math.min(room, left);
    rows.push({ paymentId, registrationId, orderItemId: it.id, amountCents: a });
    left -= a;
  }
  if (left > 0) rows.push({ paymentId, registrationId, orderItemId: null, amountCents: left }); // trop-perçu : visible, non affecté
  if (rows.length) await tx.insert(schema.paymentAllocations).values(rows);
}

export type SucceededEvent = {
  provider: "stripe" | "simulation" | "manual";
  providerRef: string | null; // payment_intent : clé d'idempotence
  orderId: string;
  installmentId?: string | null;
  amountCents: number;
  method: "CARD" | "SEPA_DEBIT" | "CHEQUE" | "TRANSFER" | "CASH" | "SIMULATION";
  receivedAt?: Date;
  customerId?: string | null;
  paymentMethodId?: string | null;
  recordedById?: string | null;
  proofNote?: string | null;
};

/**
 * Enregistre un paiement confirmé côté serveur (webhook signé, simulation, encaissement manuel).
 * Idempotent : un même payment_intent ne crée jamais deux encaissements ni deux inscriptions.
 */
export async function applyPaymentSucceeded(ev: SucceededEvent) {
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(schema.orders).where(eq(schema.orders.id, ev.orderId)).for("update");
    if (!order) throw new Error(`Commande inconnue ${ev.orderId}`);
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, order.registrationId)).for("update");
    if (ev.providerRef) {
      const [dup] = await tx.select({ id: schema.payments.id }).from(schema.payments).where(eq(schema.payments.providerRef, ev.providerRef));
      if (dup) return { duplicate: true as const, paymentId: dup.id };
    }
    const year = new Date().getFullYear();
    const receiptNumber = await formatted(tx, "REC", year);
    const [payment] = await tx.insert(schema.payments).values({
      orderId: order.id,
      installmentId: ev.installmentId ?? null,
      method: ev.method,
      provider: ev.provider,
      providerRef: ev.providerRef,
      amountCents: ev.amountCents,
      status: "SUCCEEDED",
      receivedAt: ev.receivedAt ?? new Date(),
      receiptNumber,
      recordedById: ev.recordedById ?? null,
      proofNote: ev.proofNote ?? null,
    }).onConflictDoNothing().returning();
    if (!payment) return { duplicate: true as const, paymentId: null };

    const snapshot = reg.snapshot as Snapshot | null;
    let installmentId = ev.installmentId ?? null;
    // 1er paiement d'un échéancier : création du plan et des échéances figées à la commande
    if (order.paymentMode === "INSTALLMENTS") {
      let [plan] = await tx.select().from(schema.paymentPlans).where(eq(schema.paymentPlans.orderId, order.id));
      if (!plan) {
        const sched = snapshot?.quote.schedule ?? [];
        if (sched.length < 2) throw new Error("Échéancier absent de l'instantané");
        [plan] = await tx.insert(schema.paymentPlans).values({
          orderId: order.id,
          installmentCount: sched.length,
          providerCustomerId: ev.customerId ?? null,
          providerPaymentMethodId: ev.paymentMethodId ?? null,
          mandateText: MANDATE_TEXT,
          mandateAcceptedAt: new Date(),
        }).returning();
        const inserted = await tx.insert(schema.installments).values(
          sched.map((s) => ({ planId: plan.id, seq: s.seq, dueDate: s.dueDate, amountCents: s.amountCents, status: "SCHEDULED" as const })),
        ).returning();
        if (!installmentId) installmentId = inserted.find((i) => i.seq === 1)!.id;
      } else if (ev.paymentMethodId && !plan.providerPaymentMethodId) {
        await tx.update(schema.paymentPlans).set({ providerPaymentMethodId: ev.paymentMethodId, providerCustomerId: ev.customerId ?? plan.providerCustomerId }).where(eq(schema.paymentPlans.id, plan.id));
      }
      if (installmentId) {
        const [inst] = await tx.select().from(schema.installments).where(eq(schema.installments.id, installmentId));
        if (inst.amountCents !== ev.amountCents) await flagException(tx, reg.id, `Montant reçu ${formatEuros(ev.amountCents)} différent de l'échéance ${inst.seq} (${formatEuros(inst.amountCents)}).`);
        await tx.update(schema.installments).set({ status: "PAID", paidAt: new Date(), regularizationTokenHash: null, providerPaymentIntentId: ev.providerRef ?? inst.providerPaymentIntentId }).where(eq(schema.installments.id, installmentId));
        await tx.update(schema.payments).set({ installmentId }).where(eq(schema.payments.id, payment.id));
      }
    } else if (ev.amountCents !== order.totalCents && ev.provider !== "manual") {
      await flagException(tx, reg.id, `Montant reçu ${formatEuros(ev.amountCents)} différent du total ${formatEuros(order.totalCents)}.`);
    }
    await allocate(tx, payment.id, order.id, reg.id, ev.amountCents);
    if (order.status !== "committed") await tx.update(schema.orders).set({ status: "committed" }).where(eq(schema.orders.id, order.id));

    // Confirmation de l'inscription (première échéance réussie ou paiement intégral)
    const contact = await registrationContact(tx, reg.id);
    let confirmed = reg.status === "CONFIRMED";
    if (!confirmed && reg.status !== "CANCELLED") {
      const seat = await reserveSeats(tx, reg, "CONFIRMED", null);
      if (seat.ok) {
        await tx.update(schema.registrations).set({ status: "CONFIRMED", confirmedAt: new Date(), holdExpiresAt: null }).where(eq(schema.registrations.id, reg.id));
        await markGroupMemberships(tx, reg.id, reg.participantId);
        await tx.update(schema.waitlistEntries).set({ status: "ACCEPTED" }).where(eq(schema.waitlistEntries.registrationId, reg.id));
        await tx.update(schema.licenceRecords).set({ feeBilled: true }).where(and(eq(schema.licenceRecords.registrationId, reg.id), sql`${schema.licenceRecords.feeCents} > 0`));
        confirmed = true;
      } else {
        // Paiement tardif sans place : exception traitée par le club, jamais de surinscription
        await tx.update(schema.registrations).set({ status: "PENDING_VALIDATION" }).where(eq(schema.registrations.id, reg.id));
        await flagException(tx, reg.id, "Paiement reçu alors qu'aucune place n'était disponible (réservation expirée). Proposer un autre groupe ou rembourser.");
      }
    } else if (reg.status === "CANCELLED") {
      await flagException(tx, reg.id, "Paiement reçu sur une inscription annulée : remboursement à traiter.");
    }
    await recomputeFinancialStatus(tx, reg.id);

    const url = `${config.appUrl}/espace/inscriptions/${reg.id}`;
    await queueEmail(tx, { to: contact.email, template: "receipt", registrationId: reg.id, dedupeKey: `receipt:${payment.id}`,
      data: { receipt: receiptNumber, amount: formatEuros(ev.amountCents), date: formatDate(todayParis()), reference: reg.reference, url: `${config.appUrl}/espace/recus/${payment.id}` } });
    if (confirmed && reg.status !== "CONFIRMED") {
      await queueEmail(tx, { to: contact.email, template: "registration_confirmed", registrationId: reg.id, dedupeKey: `confirmed:${reg.id}`,
        data: { participant: contact.participantName, offer: contact.offer.title, reference: reg.reference, url } });
      if (order.paymentMode === "INSTALLMENTS" && snapshot) {
        const lines = snapshot.quote.schedule.map((s) => `Échéance ${s.seq} — ${formatDate(s.dueDate)} : ${formatEuros(s.amountCents)}`).join("\n");
        await queueEmail(tx, { to: contact.email, template: "schedule", registrationId: reg.id, dedupeKey: `schedule:${order.id}`,
          data: { reference: reg.reference, total: formatEuros(order.totalCents), lines, url } });
      }
    }
    return { duplicate: false as const, paymentId: payment.id, confirmed };
  });
}

export const MANDATE_TEXT =
  "J'autorise le Tennis Club Les Acacias à prélever, via son prestataire de paiement, les échéances restantes de cet échéancier aux dates et montants indiqués, sur le moyen de paiement enregistré.";

async function markGroupMemberships(tx: Tx, registrationId: string, participantId: string) {
  const comps = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, registrationId));
  for (const c of comps) {
    if (!c.groupId) continue;
    const [existing] = await tx.select().from(schema.groupMemberships).where(and(eq(schema.groupMemberships.componentId, c.id), eq(schema.groupMemberships.active, true)));
    if (!existing) await tx.insert(schema.groupMemberships).values({ groupId: c.groupId, componentId: c.id, participantId });
  }
}

export async function flagException(tx: DbOrTx, registrationId: string, note: string) {
  const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId));
  const exceptionNote = [reg.exceptionNote, `${new Date().toISOString()} — ${note}`].filter(Boolean).join("\n");
  await tx.update(schema.registrations).set({ exceptionNote }).where(eq(schema.registrations.id, registrationId));
  await audit(tx, { action: "registration.exception", entity: "registration", entityId: registrationId, after: { note } });
  if (config.clubContactEmail) {
    await queueEmail(tx, { to: config.clubContactEmail, template: "staff_alert", dedupeKey: `alert:${registrationId}:${sha256(note).slice(0, 16)}`,
      data: { title: `Exception sur l'inscription ${reg.reference}`, body: note, url: `${config.appUrl}/admin/inscriptions/${registrationId}` } });
  }
}

/** Échec d'une échéance future : statut d'impayé, notification et lien de régularisation. Pas d'annulation automatique. */
export async function applyInstallmentFailed(installmentId: string, error: string, requiresAction: boolean, paymentIntentId: string | null) {
  return db.transaction(async (tx) => {
    const [inst] = await tx.select().from(schema.installments).where(eq(schema.installments.id, installmentId)).for("update");
    if (!inst || inst.status === "PAID") return null;
    const token = randomToken();
    await tx.update(schema.installments).set({
      status: requiresAction ? "REQUIRES_ACTION" : "FAILED",
      lastError: error.slice(0, 500),
      regularizationTokenHash: sha256(token),
      providerPaymentIntentId: paymentIntentId ?? inst.providerPaymentIntentId,
    }).where(eq(schema.installments.id, inst.id));
    const [plan] = await tx.select().from(schema.paymentPlans).where(eq(schema.paymentPlans.id, inst.planId));
    const [order] = await tx.select().from(schema.orders).where(eq(schema.orders.id, plan.orderId));
    const contact = await registrationContact(tx, order.registrationId);
    await recomputeFinancialStatus(tx, order.registrationId);
    await queueEmail(tx, { to: contact.email, template: "payment_failed", registrationId: order.registrationId,
      dedupeKey: `failed:${inst.id}:${inst.attemptCount}`,
      data: { amount: formatEuros(inst.amountCents), reference: contact.reg.reference, url: `${config.appUrl}/lien/regulariser/${token}` } });
    await audit(tx, { action: "installment.failed", entity: "installment", entityId: inst.id, after: { error, requiresAction } });
    return token;
  });
}

/** Prélève les échéances arrivées à terme. Idempotent (clé par échéance et tentative). */
export async function chargeDueInstallments(today = todayParis()) {
  const due = await db.select({ inst: schema.installments, plan: schema.paymentPlans, order: schema.orders })
    .from(schema.installments)
    .innerJoin(schema.paymentPlans, eq(schema.paymentPlans.id, schema.installments.planId))
    .innerJoin(schema.orders, eq(schema.orders.id, schema.paymentPlans.orderId))
    .where(and(eq(schema.installments.status, "SCHEDULED"), sql`${schema.installments.dueDate} <= ${today}`));
  const results: { id: string; status: string }[] = [];
  for (const { inst, plan, order } of due) {
    const claimed = await db.update(schema.installments)
      .set({ status: "PROCESSING", attemptCount: inst.attemptCount + 1 })
      .where(and(eq(schema.installments.id, inst.id), eq(schema.installments.status, "SCHEDULED")))
      .returning();
    if (!claimed.length) continue;
    const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, order.registrationId));
    if (reg.status === "CANCELLED") {
      await db.update(schema.installments).set({ status: "CANCELLED" }).where(eq(schema.installments.id, inst.id));
      continue;
    }
    if (!plan.providerCustomerId || !plan.providerPaymentMethodId) {
      await applyInstallmentFailed(inst.id, "Aucun moyen de paiement enregistré", true, null);
      results.push({ id: inst.id, status: "requires_action" });
      continue;
    }
    const provider = await getProvider();
    const res = await provider.chargeOffSession({
      installmentId: inst.id, orderId: order.id, registrationId: order.registrationId, amountCents: inst.amountCents,
      customerId: plan.providerCustomerId, paymentMethodId: plan.providerPaymentMethodId,
      idempotencyKey: `installment-${inst.id}-${inst.attemptCount + 1}`,
      description: `Échéance ${inst.seq}/${plan.installmentCount} — ${reg.reference}`,
    });
    if (res.status === "succeeded") {
      await applyPaymentSucceeded({ provider: provider.name, providerRef: res.paymentIntentId, orderId: order.id, installmentId: inst.id,
        amountCents: inst.amountCents, method: provider.name === "simulation" ? "SIMULATION" : "CARD" });
    } else {
      await applyInstallmentFailed(inst.id, res.error, res.status === "requires_action", res.paymentIntentId);
    }
    results.push({ id: inst.id, status: res.status });
  }
  return results;
}

/** Remboursement autorisé (prestataire ou manuel), plafonné au montant encaissé non remboursé. */
export async function createRefund(opts: { paymentId: string; amountCents: number; reason: string; actorId: string; manualNote?: string; idempotencyKey: string }) {
  if (!Number.isInteger(opts.amountCents) || opts.amountCents <= 0) throw new HttpError(422, "Montant de remboursement invalide.");
  const prepared = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(schema.refunds).where(eq(schema.refunds.idempotencyKey, opts.idempotencyKey));
    if (existing) return { refund: existing, payment: null, created: false };
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, opts.paymentId)).for("update");
    if (!p || p.status === "FAILED") throw new HttpError(404, "Paiement introuvable.");
    const r = await tx.execute<{ s: number }>(sql`select coalesce(sum(amount_cents),0)::int as s from refunds where payment_id = ${p.id} and status <> 'failed'`);
    if (opts.amountCents > p.amountCents - Number(r.rows[0].s)) throw new HttpError(422, "Le remboursement dépasse le montant encaissé restant.");
    const [refund] = await tx.insert(schema.refunds).values({
      paymentId: p.id, amountCents: opts.amountCents, reason: opts.reason, status: "pending", createdById: opts.actorId, idempotencyKey: opts.idempotencyKey,
    }).returning();
    await audit(tx, { actorId: opts.actorId, action: "refund.create", entity: "payment", entityId: p.id, after: { amountCents: opts.amountCents, reason: opts.reason } });
    return { refund, payment: p, created: true };
  });
  if (!prepared.created || !prepared.payment) return prepared.refund;
  const p = prepared.payment;
  let status: "succeeded" | "pending" | "failed" = "succeeded";
  let providerRef: string | null = null;
  if (p.provider === "manual" || !p.providerRef) {
    providerRef = null; // remboursement hors ligne (chèque, virement) : enregistré par le club
  } else {
    const provider = await getProvider();
    const res = await provider.refund({ paymentRef: p.providerRef, amountCents: opts.amountCents, idempotencyKey: `refund-${prepared.refund.id}` });
    status = res.status; providerRef = res.id;
  }
  return finalizeRefund(prepared.refund.id, status, providerRef);
}

export async function finalizeRefund(refundId: string, status: "succeeded" | "pending" | "failed", providerRef: string | null) {
  return db.transaction(async (tx) => {
    const [rf] = await tx.select().from(schema.refunds).where(eq(schema.refunds.id, refundId)).for("update");
    const creditNoteNumber = status === "succeeded" && !rf.creditNoteNumber ? await formatted(tx, "AV", new Date().getFullYear()) : rf.creditNoteNumber;
    const [updated] = await tx.update(schema.refunds).set({ status, providerRef: providerRef ?? rf.providerRef, creditNoteNumber }).where(eq(schema.refunds.id, refundId)).returning();
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, rf.paymentId));
    const regs = await tx.selectDistinct({ id: schema.paymentAllocations.registrationId }).from(schema.paymentAllocations).where(eq(schema.paymentAllocations.paymentId, p.id));
    for (const r of regs) await recomputeFinancialStatus(tx, r.id);
    return updated;
  });
}

/** Remboursement signalé par le prestataire (webhook) : idempotent sur l'identifiant du remboursement. */
export async function applyProviderRefund(ev: { paymentRef: string; refundRef: string; amountCents: number; status: "succeeded" | "pending" | "failed" }) {
  const [existing] = await db.select().from(schema.refunds).where(eq(schema.refunds.providerRef, ev.refundRef));
  if (existing) {
    if (existing.status !== ev.status) await finalizeRefund(existing.id, ev.status, ev.refundRef);
    return;
  }
  const [p] = await db.select().from(schema.payments).where(eq(schema.payments.providerRef, ev.paymentRef));
  if (!p) return;
  const [rf] = await db.insert(schema.refunds).values({
    paymentId: p.id, amountCents: ev.amountCents, reason: "Remboursement effectué depuis le tableau de bord du prestataire", status: "pending",
    providerRef: ev.refundRef, idempotencyKey: `provider-${ev.refundRef}`,
  }).onConflictDoNothing().returning();
  if (rf) await finalizeRefund(rf.id, ev.status, ev.refundRef);
}

export async function applyDispute(paymentRef: string, open: boolean) {
  await db.transaction(async (tx) => {
    const [p] = await tx.update(schema.payments).set({ status: open ? "DISPUTED" : "SUCCEEDED" }).where(eq(schema.payments.providerRef, paymentRef)).returning();
    if (!p) return;
    const regs = await tx.selectDistinct({ id: schema.paymentAllocations.registrationId }).from(schema.paymentAllocations).where(eq(schema.paymentAllocations.paymentId, p.id));
    for (const r of regs) {
      await recomputeFinancialStatus(tx, r.id);
      if (open) await flagException(tx, r.id, "Paiement contesté auprès de la banque.");
    }
  });
}

/** Marque en retard les échéances échues non réglées (recalcul des statuts). */
export async function refreshOverdue() {
  const graceLimit = addDays(todayParis(), -config.overdueGraceDays);
  const rows = await db.selectDistinct({ id: schema.orders.registrationId }).from(schema.installments)
    .innerJoin(schema.paymentPlans, eq(schema.paymentPlans.id, schema.installments.planId))
    .innerJoin(schema.orders, eq(schema.orders.id, schema.paymentPlans.orderId))
    .where(and(inArray(schema.installments.status, ["SCHEDULED", "FAILED", "REQUIRES_ACTION"]), lt(schema.installments.dueDate, graceLimit)));
  for (const r of rows) await db.transaction((tx) => recomputeFinancialStatus(tx, r.id));
  return rows.length;
}

export async function cancelOpenOrders(tx: DbOrTx, registrationId: string, exceptOrderId?: string) {
  const conds = [eq(schema.orders.registrationId, registrationId), eq(schema.orders.status, "open")];
  if (exceptOrderId) conds.push(ne(schema.orders.id, exceptOrderId));
  return tx.update(schema.orders).set({ status: "cancelled" }).where(and(...conds)).returning();
}
