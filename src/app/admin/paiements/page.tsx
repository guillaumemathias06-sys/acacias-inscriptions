import Link from "next/link";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageTitle, StatusBadge } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { formatDate, formatInstant, todayParis } from "@/lib/dates";
import { formatEuros } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paiements" };

export default async function Payments() {
  await requireStaff(["ADMIN", "FINANCE_READ"]);
  const today = todayParis();
  const late = await db.select({ i: schema.installments, r: schema.registrations }).from(schema.installments)
    .innerJoin(schema.paymentPlans, eq(schema.paymentPlans.id, schema.installments.planId))
    .innerJoin(schema.orders, eq(schema.orders.id, schema.paymentPlans.orderId))
    .innerJoin(schema.registrations, eq(schema.registrations.id, schema.orders.registrationId))
    .where(and(inArray(schema.installments.status, ["FAILED", "REQUIRES_ACTION", "SCHEDULED"]), sql`${schema.installments.dueDate} <= ${today}`))
    .orderBy(schema.installments.dueDate);
  const recent = await db.select({ p: schema.payments, o: schema.orders, r: schema.registrations }).from(schema.payments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.payments.orderId)).innerJoin(schema.registrations, eq(schema.registrations.id, schema.orders.registrationId))
    .orderBy(desc(schema.payments.receivedAt)).limit(100);
  const disputes = await db.select().from(schema.registrations).where(eq(schema.registrations.financialStatus, "DISPUTED"));
  const exceptions = await db.select().from(schema.registrations).where(isNotNull(schema.registrations.exceptionNote)).orderBy(desc(schema.registrations.updatedAt)).limit(50);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle sub="Encaissements confirmés côté serveur uniquement (webhook signé ou saisie manuelle justifiée).">Paiements</PageTitle><a href="/api/admin/export/payments" className="btn-secondary">Export paiements (CSV)</a></div>
      <section className="card mb-6 overflow-x-auto"><h2 className="font-heading text-xl font-bold mb-2">Échéances exigibles non réglées</h2>
        <table className="table"><thead><tr><th>Inscription</th><th>Échéance</th><th>Date</th><th>Montant</th><th>Statut</th><th>Dernière erreur</th></tr></thead>
          <tbody>{late.length === 0 ? <tr><td colSpan={6} className="hint">Aucune.</td></tr> : late.map(({ i, r }) => (
            <tr key={i.id}><td><Link className="underline" href={`/admin/inscriptions/${r.id}`}>{r.reference}</Link></td><td>{i.seq}</td><td>{formatDate(i.dueDate)}</td><td>{formatEuros(i.amountCents)}</td><td><StatusBadge status={i.status} /></td><td className="text-xs">{i.lastError ?? ""}</td></tr>
          ))}</tbody></table></section>
      {(disputes.length > 0 || exceptions.length > 0) && (
        <section className="card mb-6"><h2 className="font-heading text-xl font-bold mb-2">Contestations et exceptions</h2>
          <ul className="text-sm space-y-1">{[...disputes, ...exceptions.filter((e) => !disputes.some((d) => d.id === e.id))].map((r) => <li key={r.id}><Link className="underline" href={`/admin/inscriptions/${r.id}`}>{r.reference}</Link> — <StatusBadge status={r.financialStatus} /> {r.exceptionNote?.split("\n").at(-1)}</li>)}</ul></section>
      )}
      <section className="card overflow-x-auto"><h2 className="font-heading text-xl font-bold mb-2">Derniers encaissements</h2>
        <table className="table"><thead><tr><th>Date</th><th>Reçu</th><th>Inscription</th><th>Moyen</th><th>Montant</th><th>Statut</th></tr></thead>
          <tbody>{recent.map(({ p, r }) => <tr key={p.id}><td>{formatInstant(p.receivedAt)}</td><td>{p.receiptNumber}</td><td><Link className="underline" href={`/admin/inscriptions/${r.id}`}>{r.reference}</Link></td><td>{p.method}{p.provider === "manual" ? " (manuel)" : ""}</td><td>{formatEuros(p.amountCents)}</td><td><StatusBadge status={p.status} /></td></tr>)}</tbody></table></section>
    </>
  );
}
