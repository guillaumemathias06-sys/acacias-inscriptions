import Link from "next/link";
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, PageTitle } from "@/components/ui";
import { requireStaff, hasRole } from "@/lib/auth";
import { addDays, formatDate, todayParis } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { attendanceRate, byCategory, clientsAt, DEFINITIONS, fillByGroup, headline, offerRanking, receivables, referencePeriod, registrationsBy, reenrollment } from "@/lib/metrics";
import { CATEGORIES, SPORT_LABEL, type CategoryKey } from "@/lib/catalog";

export const dynamic = "force-dynamic";
const CAT: Record<string, string> = { SCHOOL: "Écoles", CAMP: "Stages", KIDS_CLUB: "Kids Club", LICENCE: "Licences", OPTION: "Options", FEE: "Frais", OTHER: "Autres" };

function Kpi({ label, value, def, refValue, delta }: { label: string; value: string; def?: string; refValue?: string; delta?: number | null }) {
  return (
    <div className="card !p-4">
      <p className="text-sm font-semibold text-club-muted">{label}</p>
      <p className="font-heading text-3xl font-bold mt-1">{value}</p>
      {refValue !== undefined && (
        <p className="text-sm mt-1">
          <span className="text-club-muted">Réf. : {refValue}</span>
          {delta !== undefined && delta !== null && <span className={`ml-2 font-semibold ${delta >= 0 ? "text-[color:var(--success)]" : "text-[color:var(--danger)]"}`}>{delta >= 0 ? "▲ +" : "▼ "}{delta} %</span>}
        </p>
      )}
      {def && <p className="text-xs text-club-muted mt-1">{def}</p>}
    </div>
  );
}
const pct = (a: number, b: number) => (b === 0 ? null : Math.round(((a - b) / b) * 100));

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "FINANCE_READ"]);
  const sp = await searchParams;
  const today = todayParis();
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const period = { from: re.test(sp.du ?? "") ? sp.du! : addDays(today, -365), to: re.test(sp.au ?? "") ? sp.au! : today };
  const defRef = referencePeriod(period);
  const ref = { from: re.test(sp.ref_du ?? "") ? sp.ref_du! : defRef.from, to: re.test(sp.ref_au ?? "") ? sp.ref_au! : defRef.to };
  const clientDate = re.test(sp.date ?? "") ? sp.date! : period.to;
  const money = hasRole(ctx, ["ADMIN", "FINANCE_READ"]);
  const [h, hRef, rcv, cats, ranking, clients, bySport, byAge, bySource, fill, att] = await Promise.all([
    headline(period), headline(ref), receivables(), byCategory(period), offerRanking(period, ref), clientsAt(clientDate), registrationsBy("sport", period),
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
        <fieldset className="flex flex-wrap gap-3"><legend className="label">Période</legend>
          <div><label htmlFor="du" className="sr-only">Du</label><input id="du" name="du" type="date" defaultValue={period.from} className="input" /></div>
          <div><label htmlFor="au" className="sr-only">Au</label><input id="au" name="au" type="date" defaultValue={period.to} className="input" /></div>
        </fieldset>
        <fieldset className="flex flex-wrap gap-3"><legend className="label">Période de référence (par défaut : un an avant)</legend>
          <div><label htmlFor="ref_du" className="sr-only">Référence du</label><input id="ref_du" name="ref_du" type="date" defaultValue={ref.from} className="input" /></div>
          <div><label htmlFor="ref_au" className="sr-only">Référence au</label><input id="ref_au" name="ref_au" type="date" defaultValue={ref.to} className="input" /></div>
        </fieldset>
        <button className="btn-primary">Appliquer</button>
        <a href="/admin/donnees" className="btn-secondary ml-auto">Récupérer les données</a>
      </form>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <Link href="/admin/inscriptions?statut=TO_PLACE" className="contents"><Kpi label="À placer" value={String(toPlace.n)} /></Link>
        <Link href="/admin/inscriptions?statut=PENDING_VALIDATION" className="contents"><Kpi label="En attente de validation" value={String(pendingVal.n)} /></Link>
        <Kpi label="Licences à vérifier" value={String(licToCheck.n)} />
        <Kpi label="Demandes d'annulation" value={String(cancelReq.n)} />
      </div>

      <h2 className="font-heading text-2xl font-bold mb-3">Inscriptions <span className="text-base font-normal text-club-muted">(date de vente, {formatDate(period.from)} – {formatDate(period.to)})</span></h2>
      <div className="grid gap-3 sm:grid-cols-3 mb-6">
        <Kpi label="Inscriptions" value={String(h.registrations)} refValue={String(hRef.registrations)} delta={pct(h.registrations, hRef.registrations)} def={DEFINITIONS.registrations} />
        <Kpi label="Participants uniques" value={String(h.participants)} refValue={String(hRef.participants)} delta={pct(h.participants, hRef.participants)} def={DEFINITIONS.participants} />
        <Kpi label="Familles uniques" value={String(h.households)} refValue={String(hRef.households)} delta={pct(h.households, hRef.households)} def={DEFINITIONS.households} />
      </div>

      <section className="card mb-6 overflow-x-auto" aria-labelledby="h-rank">
        <h2 id="h-rank" className="font-heading text-2xl font-bold">Offres les plus vendues</h2>
        <p className="hint mb-3">{DEFINITIONS.ranking} Référence : {formatDate(ref.from)} – {formatDate(ref.to)}.</p>
        <table className="table">
          <thead><tr><th>#</th><th>Offre</th><th>Rubrique</th><th>Inscriptions</th><th>Réf.</th><th>Évolution</th>{money && <><th>Montant</th><th>Réf.</th></>}</tr></thead>
          <tbody>{ranking.map((r, i) => {
            const d = pct(r.registrations, r.refRegistrations);
            const c = CATEGORIES[r.rubrique as CategoryKey];
            return (
              <tr key={r.offerId}>
                <td className="font-semibold">{i + 1}</td>
                <td>{r.offer}</td>
                <td>{c ? <span className="chip" style={{ background: c.soft, color: c.color }}>{c.short}</span> : "—"}</td>
                <td className="font-semibold">{r.registrations}</td>
                <td>{r.refRegistrations}</td>
                <td>{d === null ? (r.registrations ? "nouveau" : "—") : <span className={d >= 0 ? "text-[color:var(--success)] font-semibold" : "text-[color:var(--danger)] font-semibold"}>{d >= 0 ? "▲ +" : "▼ "}{d} %</span>}</td>
                {money && <><td>{formatEuros(r.amount)}</td><td>{formatEuros(r.refAmount)}</td></>}
              </tr>
            );
          })}</tbody>
        </table>
      </section>

      <section className="card mb-6" aria-labelledby="h-clients">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="h-clients" className="font-heading text-2xl font-bold">Clients actifs et perdus</h2>
            <p className="hint">Au {formatDate(clients.date)}, comparé au {formatDate(clients.refDate)}. {DEFINITIONS.activeClients}</p>
          </div>
          <form method="get" className="flex items-end gap-2">
            {Object.entries({ du: period.from, au: period.to, ref_du: ref.from, ref_au: ref.to }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <div><label htmlFor="date" className="label">À la date du</label><input id="date" name="date" type="date" defaultValue={clientDate} className="input" /></div>
            <button className="btn-secondary">Voir</button>
          </form>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 mt-4">
          <Kpi label="Clients actifs" value={String(clients.active)} refValue={String(clients.activeRef)} delta={pct(clients.active, clients.activeRef)} />
          <Kpi label="Nouveaux" value={String(clients.newClients)} def={DEFINITIONS.newClients} />
          <Kpi label="Fidélisés" value={String(clients.retained)} def="Actifs aux deux dates." />
          <Kpi label="Perdus" value={String(clients.lost)} def={DEFINITIONS.lostClients} />
          <Kpi label="Taux de fidélisation" value={clients.retentionRate === null ? "—" : `${clients.retentionRate} %`} def="Fidélisés / actifs un an plus tôt." />
        </div>
        {clients.lost > 0 && <a className="btn-secondary btn-sm mt-4" href={`/api/admin/export/clients-perdus?date=${clientDate}`} download>Liste des clients perdus (CSV) pour les relancer</a>}
      </section>

      {money && (
        <>
          <h2 className="font-heading text-2xl font-bold mb-3">Finances</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-3">
            <Kpi label="Commandé (date de vente)" value={formatEuros(h.ordered)} refValue={formatEuros(hRef.ordered)} delta={pct(h.ordered, hRef.ordered)} def={DEFINITIONS.ordered} />
            <Kpi label="Encaissé (date d'encaissement)" value={formatEuros(h.collected)} refValue={formatEuros(hRef.collected)} delta={pct(h.collected, hRef.collected)} def={DEFINITIONS.collected} />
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
        {[["Par sport", bySport.map((r) => ({ ...r, key: SPORT_LABEL[r.key] ?? r.key }))], ["Par tranche d'âge (à la date de référence)", byAge], ["Par provenance (lien / QR / campagne)", bySource.map((r) => ({ ...r, key: r.key.replace(/^GENERAL_LINK/, "Lien général").replace(/^QR/, "QR code").replace(/^CAMPAIGN/, "Campagne").replace(/^CLUB/, "Saisie club").replace(/^LEGACY_IMPORT/, "Reprise").replace(/^UNKNOWN/, "Non renseignée") }))]].map(([title, rows]) => (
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
