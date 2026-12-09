import Link from "next/link";
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, PageTitle } from "@/components/ui";
import { requireStaff, hasRole } from "@/lib/auth";
import { addDays, formatDate, todayParis } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { attendanceRate, byCategory, DEFINITIONS, fillByGroup, headline, receivables, registrationsBy, reenrollment } from "@/lib/metrics";
import { SPORT_LABEL } from "@/lib/catalog";

export const dynamic = "force-dynamic";
const CAT: Record<string, string> = { SCHOOL: "Écoles", CAMP: "Stages", KIDS_CLUB: "Kids Club", LICENCE: "Licences", OPTION: "Options", FEE: "Frais", OTHER: "Autres" };

function Kpi({ label, value, def }: { label: string; value: string; def?: string }) {
  return (
    <div className="card !p-4">
      <p className="text-sm font-semibold text-club-muted">{label}</p>
      <p className="font-heading text-3xl font-bold mt-1">{value}</p>
      {def && <p className="text-xs text-club-muted mt-1">{def}</p>}
    </div>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "FINANCE_READ"]);
  const sp = await searchParams;
  const today = todayParis();
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const period = { from: re.test(sp.du ?? "") ? sp.du! : addDays(today, -365), to: re.test(sp.au ?? "") ? sp.au! : today };
  const money = hasRole(ctx, ["ADMIN", "FINANCE_READ"]);
  const [h, rcv, cats, byOffer, bySport, byAge, bySource, fill, att] = await Promise.all([
    headline(period), receivables(), byCategory(period), registrationsBy("offer", period), registrationsBy("sport", period),
    registrationsBy("age", period), registrationsBy("source", period), fillByGroup(), attendanceRate(period),
  ]);
  const [toPlace] = await db.select({ n: count() }).from(schema.registrations).where(eq(schema.registrations.status, "TO_PLACE"));
  const [pendingVal] = await db.select({ n: count() }).from(schema.registrations).where(eq(schema.registrations.status, "PENDING_VALIDATION"));
  const [licToCheck] = await db.select({ n: count() }).from(schema.licenceRecords).where(eq(schema.licenceRecords.status, "TO_VERIFY"));
  const [cancelReq] = await db.select({ n: count() }).from(schema.cancellationRequests).where(eq(schema.cancellationRequests.status, "open"));
  const exceptions = await db.select().from(schema.registrations).where(isNotNull(schema.registrations.exceptionNote)).orderBy(desc(schema.registrations.updatedAt)).limit(5);
  const seasons = (await db.select().from(schema.seasons).where(isNotNull(schema.seasons.startDate)).orderBy(desc(schema.seasons.startDate)));
  const re2 = seasons.length >= 2 ? await reenrollment(seasons[1].id, seasons[0].id) : null;
  void and; void sql;

  return (
    <>
      <PageTitle sub="Chaque indicateur précise sa base de date. Les montants encaissés ne sont ni un résultat comptable ni une marge (coûts des entraîneurs et charges non inclus).">Tableau de bord</PageTitle>
      <form className="card !p-4 mb-6 flex flex-wrap items-end gap-3" method="get">
        <div><label htmlFor="du" className="label">Du</label><input id="du" name="du" type="date" defaultValue={period.from} className="input" /></div>
        <div><label htmlFor="au" className="label">Au</label><input id="au" name="au" type="date" defaultValue={period.to} className="input" /></div>
        <button className="btn-primary">Appliquer</button>
        <a href={`/api/admin/export/registrations`} className="btn-secondary ml-auto">Export inscriptions (CSV)</a>
      </form>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <Link href="/admin/inscriptions?statut=TO_PLACE" className="contents"><Kpi label="À placer" value={String(toPlace.n)} /></Link>
        <Link href="/admin/inscriptions?statut=PENDING_VALIDATION" className="contents"><Kpi label="En attente de validation" value={String(pendingVal.n)} /></Link>
        <Kpi label="Licences à vérifier" value={String(licToCheck.n)} />
        <Kpi label="Demandes d'annulation" value={String(cancelReq.n)} />
      </div>

      <h2 className="font-heading text-2xl font-bold mb-3">Inscriptions <span className="text-base font-normal text-club-muted">(date de vente, {formatDate(period.from)} – {formatDate(period.to)})</span></h2>
      <div className="grid gap-3 sm:grid-cols-3 mb-6">
        <Kpi label="Participants uniques" value={String(h.participants)} def={DEFINITIONS.participants} />
        <Kpi label="Familles uniques" value={String(h.households)} def={DEFINITIONS.households} />
        <Kpi label="Inscriptions" value={String(h.registrations)} def={DEFINITIONS.registrations} />
      </div>

      {money && (
        <>
          <h2 className="font-heading text-2xl font-bold mb-3">Finances</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-3">
            <Kpi label="Commandé (date de vente)" value={formatEuros(h.ordered)} def={DEFINITIONS.ordered} />
            <Kpi label="Encaissé (date d'encaissement)" value={formatEuros(h.collected)} def={DEFINITIONS.collected} />
            <Kpi label="Remboursé" value={formatEuros(h.refunded)} def={DEFINITIONS.refunded} />
            <Kpi label="Reste à encaisser" value={formatEuros(rcv.outstanding)} def={DEFINITIONS.outstanding} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3 mb-6">
            <Kpi label="Exigible à ce jour (non réglé)" value={formatEuros(rcv.dueToDate)} def={DEFINITIONS.dueToDate} />
            <Kpi label="Échéances futures" value={formatEuros(rcv.future)} def={DEFINITIONS.future} />
            <Kpi label="En retard" value={formatEuros(rcv.overdue)} def={DEFINITIONS.overdue} />
          </div>
          <div className="card mb-6">
            <h3 className="font-heading text-xl font-bold mb-2">Commandé par catégorie</h3>
            <table className="table"><thead><tr><th>Catégorie</th><th>Lignes</th><th>Montant</th></tr></thead>
              <tbody>{cats.length === 0 ? <tr><td colSpan={3} className="hint">Aucune donnée sur la période.</td></tr> : cats.map((c) => <tr key={c.category}><td>{CAT[c.category] ?? c.category}</td><td>{c.lines}</td><td>{formatEuros(c.amount)}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}

      <div className="grid gap-6 lg:grid-cols-2 mb-6">
        {[["Par offre", byOffer], ["Par sport", bySport.map((r) => ({ ...r, key: SPORT_LABEL[r.key] ?? r.key }))], ["Par tranche d'âge (à la date de référence)", byAge], ["Par provenance (lien / QR / campagne)", bySource.map((r) => ({ ...r, key: r.key.replace(/^GENERAL_LINK/, "Lien général").replace(/^QR/, "QR code").replace(/^CAMPAIGN/, "Campagne").replace(/^CLUB/, "Saisie club").replace(/^LEGACY_IMPORT/, "Reprise").replace(/^UNKNOWN/, "Non renseignée") }))]].map(([title, rows]) => (
          <div key={title as string} className="card">
            <h3 className="font-heading text-xl font-bold mb-2">{title as string}</h3>
            <table className="table"><thead><tr><th>Valeur</th><th>Inscriptions</th><th>Participants</th></tr></thead>
              <tbody>{(rows as { key: string; registrations: number; participants: number }[]).length === 0 ? <tr><td colSpan={3} className="hint">Aucune donnée.</td></tr> :
                (rows as { key: string; registrations: number; participants: number }[]).map((r) => <tr key={r.key}><td>{r.key}</td><td>{r.registrations}</td><td>{r.participants}</td></tr>)}</tbody>
            </table>
          </div>
        ))}
      </div>

      <div className="card mb-6 overflow-x-auto">
        <h3 className="font-heading text-xl font-bold mb-1">Remplissage des groupes (prochaine séance)</h3>
        <p className="hint mb-2">{DEFINITIONS.fill}</p>
        <table className="table"><thead><tr><th>Offre</th><th>Groupe</th><th>Prochaine séance</th><th>Confirmés</th><th>Réservés (paiement en cours)</th><th>Capacité</th><th>Restant</th></tr></thead>
          <tbody>{fill.map((f) => <tr key={f.group_id}><td>{f.offer}</td><td><Link className="underline" href={`/admin/groupes/${f.group_id}`}>{f.group_name}</Link></td><td>{f.next_date ? formatDate(f.next_date) : "—"}</td><td>{f.used}</td><td>{f.held}</td><td>{f.capacity ?? "À renseigner"}</td><td>{f.capacity === null ? "—" : Math.max(0, f.capacity - f.used - f.held)}</td></tr>)}</tbody>
        </table>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card">
          <h3 className="font-heading text-xl font-bold mb-1">Présence réelle / inscription théorique</h3>
          <p className="hint mb-2">{DEFINITIONS.attendance}</p>
          <p>{att.theoretical ? `${att.present} présences sur ${att.theoretical} places confirmées (${Math.round((att.present / att.theoretical) * 100)} %) · ${att.absent} absences · ${att.excused} absences signalées` : "Aucune séance pointée sur la période."}</p>
        </div>
        <div className="card">
          <h3 className="font-heading text-xl font-bold mb-1">Réinscription</h3>
          {re2 ? <p>{re2.returned} participant(s) sur {re2.base} de « {seasons[1].name} » sont réinscrits en « {seasons[0].name} »{re2.base ? ` (${Math.round((re2.returned / re2.base) * 100)} %)` : ""}.</p> : <p className="hint">Disponible à partir de deux saisons.</p>}
        </div>
      </div>

      {exceptions.length > 0 && (
        <div className="mt-6"><Notice tone="warning" title="Exceptions à traiter">
          <ul className="list-disc pl-5">{exceptions.map((e) => <li key={e.id}><Link href={`/admin/inscriptions/${e.id}`} className="underline">{e.reference}</Link> — {e.exceptionNote!.split("\n").at(-1)}</li>)}</ul>
        </Notice></div>
      )}
    </>
  );
}
