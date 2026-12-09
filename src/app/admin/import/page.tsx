import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { Notice, PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { formatInstant } from "@/lib/dates";
import { importLegacy, legacyStatus } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reprise de l'ancien parcours" };

export default async function Import({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN"]);
  const rows = await db.select().from(schema.legacyRequests).orderBy(desc(schema.legacyRequests.importedAt)).limit(500);
  const emails = new Map<string, number>();
  rows.forEach((r) => emails.set(r.parentEmail, (emails.get(r.parentEmail) ?? 0) + 1));
  return (
    <>
      <PageTitle sub="Formulaire actuel : stages.les-acacias-tennis-padel-foot.com/reserver (demandes de pré-réservation).">Reprise de l&apos;ancien parcours</PageTitle>
      <Flash sp={await searchParams} />
      <Notice tone="warning" title="Transition encadrée">
        <ol className="list-decimal pl-5 text-sm space-y-1">
          <li>Auditer les demandes existantes ; importer un export CSV uniquement s&apos;il est fourni et autorisé.</li>
          <li>Dédoublonner (même email, même enfant, mêmes semaines) puis recontacter les familles : les demandes historiques ne sont jamais des inscriptions payées.</li>
          <li>Ne remplacer le lien public / rediriger l&apos;ancien formulaire qu&apos;après validation du nouveau parcours. Aucune modification du site public ou du DNS n&apos;est faite par cette application.</li>
        </ol>
      </Notice>
      <form action={importLegacy} className="card my-6 flex flex-wrap items-end gap-3">
        <div><label htmlFor="file" className="label">Export CSV (en-têtes : email, téléphone, enfant, âge, formule, vacances, repas, semaines)</label><input id="file" name="file" type="file" accept=".csv,text/csv" required className="input pt-2" /></div>
        <button className="btn-primary">Importer</button>
      </form>
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Importée</th><th>Parent</th><th>Enfant</th><th>Formule</th><th>Vacances / semaines</th><th>Repas</th><th>Statut</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={7} className="hint">Aucune demande importée.</td></tr> : rows.map((r) => (
          <tr key={r.id}><td className="whitespace-nowrap">{formatInstant(r.importedAt)}</td><td>{r.parentEmail}{(emails.get(r.parentEmail) ?? 0) > 1 && <span className="block text-xs font-semibold text-[color:var(--warning)]">! {emails.get(r.parentEmail)} demandes, doublon possible</span>}<span className="block hint">{r.parentPhone}</span></td>
            <td>{r.childName} {r.childAge ? `(${r.childAge})` : ""}</td><td>{r.formula}</td><td>{r.holidays} {r.weeks}</td><td>{r.meals}</td>
            <td><form action={legacyStatus} className="flex gap-1"><input type="hidden" name="id" value={r.id} />
              <select name="status" defaultValue={r.status} aria-label="Statut" className="input !min-h-[36px]"><option value="to_review">À examiner</option><option value="contacted">Contactée</option><option value="converted">Convertie</option><option value="duplicate">Doublon</option><option value="ignored">Ignorée</option></select>
              <button className="btn-secondary btn-sm">OK</button></form></td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
