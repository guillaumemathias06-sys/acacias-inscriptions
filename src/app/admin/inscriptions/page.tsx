import Link from "next/link";
import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { PageTitle, StatusBadge } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { formatDate, formatInstant } from "@/lib/dates";
import { formatEuros } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inscriptions" };
const STATUSES = [["TO_PLACE", "À placer"], ["PENDING_VALIDATION", "En attente de validation"], ["PENDING_PAYMENT", "En attente de paiement"], ["CONFIRMED", "Confirmée"], ["WAITLIST", "Liste d'attente"], ["CANCELLED", "Annulée"], ["DRAFT", "Brouillon"]];
const FIN = [["UNPAID", "Non payé"], ["PARTIALLY_PAID", "Partiellement payé"], ["PAID", "Payé"], ["OVERDUE", "En retard"], ["PARTIALLY_REFUNDED", "Part. remboursé"], ["REFUNDED", "Remboursé"], ["DISPUTED", "Contesté"]];

export default async function Registrations({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN", "REGISTRAR", "FINANCE_READ"]);
  const sp = await searchParams;
  const conds: SQL[] = [];
  if (sp.statut) conds.push(eq(schema.registrations.status, sp.statut as never));
  if (sp.fin) conds.push(eq(schema.registrations.financialStatus, sp.fin as never));
  if (sp.sport) conds.push(eq(schema.offers.sport, sp.sport as never));
  if (sp.offre && /^[0-9a-f-]{36}$/.test(sp.offre)) conds.push(eq(schema.offers.id, sp.offre));
  if (sp.saison && /^[0-9a-f-]{36}$/.test(sp.saison)) conds.push(eq(schema.offers.seasonId, sp.saison));
  if (sp.groupe && /^[0-9a-f-]{36}$/.test(sp.groupe)) conds.push(sql`exists (select 1 from registration_components rc where rc.registration_id = ${schema.registrations.id} and rc.group_id = ${sp.groupe})`);
  if (sp.age === "enfant") conds.push(sql`${schema.participants.birthDate} > (current_date - interval '18 years')`);
  if (sp.age === "adulte") conds.push(sql`${schema.participants.birthDate} <= (current_date - interval '18 years')`);
  if (sp.q) { const q = `%${sp.q.trim()}%`; conds.push(or(ilike(schema.participants.lastName, q), ilike(schema.participants.firstName, q), ilike(schema.registrations.reference, q))!); }
  const rows = await db.select({ r: schema.registrations, o: schema.offers, p: schema.participants, v: schema.offerVariants })
    .from(schema.registrations).innerJoin(schema.offers, eq(schema.offers.id, schema.registrations.offerId))
    .innerJoin(schema.participants, eq(schema.participants.id, schema.registrations.participantId))
    .innerJoin(schema.offerVariants, eq(schema.offerVariants.id, schema.registrations.variantId))
    .where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.registrations.createdAt)).limit(300);
  const offers = await db.select({ id: schema.offers.id, title: schema.offers.title }).from(schema.offers).orderBy(schema.offers.title);
  const seasons = await db.select().from(schema.seasons);
  const groups = await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).orderBy(schema.groups.name);
  const sel = (name: string, label: string, opts: string[][]) => (
    <div><label htmlFor={`f-${name}`} className="label">{label}</label>
      <select id={`f-${name}`} name={name} defaultValue={sp[name] ?? ""} className="input"><option value="">Tous</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
  );
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle>Inscriptions</PageTitle><a href="/api/admin/export/registrations" className="btn-secondary">Export CSV</a></div>
      <Flash sp={sp} />
      <form method="get" className="card !p-4 mb-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-9 gap-3 items-end">
        <div className="col-span-2"><label htmlFor="q" className="label">Recherche</label><input id="q" name="q" defaultValue={sp.q} className="input" placeholder="Nom, prénom, référence" /></div>
        {sel("statut", "Statut", STATUSES)}{sel("fin", "Paiement", FIN)}{sel("sport", "Sport", [["TENNIS", "Tennis"], ["PADEL", "Padel"], ["DUO", "Duo"], ["MULTI", "Multi"]])}
        {sel("offre", "Offre", offers.map((o) => [o.id, o.title]))}{sel("groupe", "Groupe", groups.map((g) => [g.id, g.name]))}{sel("saison", "Saison", seasons.map((s) => [s.id, s.name]))}
        {sel("age", "Âge", [["enfant", "Mineurs"], ["adulte", "Adultes"]])}
        <button className="btn-primary">Filtrer</button>
      </form>
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Référence</th><th>Participant</th><th>Offre</th><th>Statut</th><th>Paiement</th><th>Total</th><th>Créée</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={7} className="hint">Aucune inscription.</td></tr> : rows.map(({ r, o, p, v }) => (
          <tr key={r.id}>
            <td><Link href={`/admin/inscriptions/${r.id}`} className="font-semibold underline">{r.reference}</Link>{r.exceptionNote && <span className="block text-xs font-semibold text-[color:var(--warning)]">! Exception</span>}</td>
            <td>{p.lastName} {p.firstName}<span className="block hint">{formatDate(p.birthDate)}</span></td>
            <td>{o.title}<span className="block hint">{v.label}</span></td>
            <td><StatusBadge status={r.status} /></td><td><StatusBadge status={r.financialStatus} /></td>
            <td>{formatEuros(r.totalCents)}</td><td className="whitespace-nowrap">{formatInstant(r.createdAt)}</td>
          </tr>
        ))}</tbody>
      </table>{rows.length === 300 && <p className="hint mt-2">300 premières lignes : affinez les filtres ou utilisez l&apos;export.</p>}</div>
    </>
  );
}
