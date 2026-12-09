import { asc, desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { Notice, PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { saveLicenceRate, saveSeason } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Saisons et licences" };
const eu = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));

export default async function Seasons({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN"]);
  const seasons = await db.select().from(schema.seasons).orderBy(desc(schema.seasons.createdAt));
  const rates = await db.select().from(schema.licenceRates).orderBy(asc(schema.licenceRates.sport), asc(schema.licenceRates.minAge));
  return (
    <>
      <PageTitle sub="Dates réelles, jours fériés et exclusions, date de référence pour l'âge. La grille de licences est éditable par saison, sport et tranche d'âge.">Saisons et licences</PageTitle>
      <Flash sp={await searchParams} />
      <div className="space-y-6">
        {[...seasons, null].map((s) => (
          <section key={s?.id ?? "new"} className={`card space-y-4 ${s ? "" : "border-2 border-dashed border-club-sky"}`}>
            <h2 className="font-heading text-xl font-bold">{s ? s.name : "Nouvelle saison"}</h2>
            <form action={saveSeason} className="grid sm:grid-cols-4 gap-3 items-end">
              <input type="hidden" name="seasonId" value={s?.id ?? ""} />
              <div><label className="label" htmlFor={`n-${s?.id}`}>Nom</label><input id={`n-${s?.id}`} name="name" defaultValue={s?.name ?? ""} required className="input" /></div>
              <div><label className="label" htmlFor={`sd-${s?.id}`}>Début</label><input id={`sd-${s?.id}`} type="date" name="startDate" defaultValue={s?.startDate ?? ""} className="input" /></div>
              <div><label className="label" htmlFor={`ed-${s?.id}`}>Fin</label><input id={`ed-${s?.id}`} type="date" name="endDate" defaultValue={s?.endDate ?? ""} className="input" /></div>
              <div><label className="label" htmlFor={`ar-${s?.id}`}>Date de référence âge</label><input id={`ar-${s?.id}`} type="date" name="ageReferenceDate" defaultValue={s?.ageReferenceDate ?? ""} className="input" /></div>
              <div className="sm:col-span-3"><label className="label" htmlFor={`ex-${s?.id}`}>Dates exclues (fériés, vacances : AAAA-MM-JJ, séparées par des virgules)</label><textarea id={`ex-${s?.id}`} name="excludedDates" rows={2} defaultValue={s?.excludedDates.join(", ") ?? ""} className="input" /></div>
              <div><label className="label" htmlFor={`st-${s?.id}`}>Statut</label><select id={`st-${s?.id}`} name="status" defaultValue={s?.status ?? "DRAFT"} className="input"><option value="DRAFT">Brouillon</option><option value="ACTIVE">Active</option><option value="CLOSED">Clôturée</option></select></div>
              <div className="sm:col-span-4"><label className="label" htmlFor={`no-${s?.id}`}>Notes</label><input id={`no-${s?.id}`} name="notes" defaultValue={s?.notes ?? ""} className="input" /></div>
              <button className="btn-primary btn-sm">Enregistrer la saison</button>
            </form>
            {s && (
              <div className="border-t border-club-ice pt-4 space-y-2">
                <h3 className="font-semibold">Grille de licences</h3>
                <Notice tone="info" title="À valider avant publication">Règle d&apos;âge de la saison fédérale et compatibilités tennis/padel à confirmer. Seules les lignes « validées » sont facturées.</Notice>
                {[...rates.filter((r) => r.seasonId === s.id), null].map((r) => (
                  <form key={r?.id ?? "new"} action={saveLicenceRate} className="grid sm:grid-cols-8 gap-2 items-end">
                    <input type="hidden" name="seasonId" value={s.id} /><input type="hidden" name="rateId" value={r?.id ?? ""} />
                    <div><label className="label" htmlFor={`rs-${r?.id ?? s.id}`}>Sport</label><select id={`rs-${r?.id ?? s.id}`} name="sport" defaultValue={r?.sport ?? "tennis"} className="input"><option>tennis</option><option>padel</option></select></div>
                    <div><label className="label" htmlFor={`rl-${r?.id ?? s.id}`}>Tranche</label><input id={`rl-${r?.id ?? s.id}`} name="label" defaultValue={r?.label ?? ""} required className="input" /></div>
                    <div><label className="label" htmlFor={`rmi-${r?.id ?? s.id}`}>Âge min</label><input id={`rmi-${r?.id ?? s.id}`} name="minAge" type="number" defaultValue={r?.minAge ?? ""} className="input" /></div>
                    <div><label className="label" htmlFor={`rma-${r?.id ?? s.id}`}>Âge max</label><input id={`rma-${r?.id ?? s.id}`} name="maxAge" type="number" defaultValue={r?.maxAge ?? ""} className="input" /></div>
                    <div><label className="label" htmlFor={`ra-${r?.id ?? s.id}`}>Montant (€)</label><input id={`ra-${r?.id ?? s.id}`} name="amount" defaultValue={eu(r?.amountCents ?? null)} className="input" /></div>
                    <div className="sm:col-span-2"><label className="label" htmlFor={`rn-${r?.id ?? s.id}`}>Règle / note</label><input id={`rn-${r?.id ?? s.id}`} name="ageRuleNote" defaultValue={r?.ageRuleNote ?? ""} className="input" /></div>
                    <div className="flex flex-col gap-1"><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="validated" defaultChecked={r?.validated} className="h-5 w-5" /> Validée</label><button className="btn-secondary btn-sm">{r ? "Enregistrer" : "Ajouter"}</button></div>
                  </form>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
