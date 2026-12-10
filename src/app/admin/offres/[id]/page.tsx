import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, count, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { Notice, StatusBadge } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { publicationIssues, UNIT_LABEL } from "@/lib/catalog";
import { config } from "@/lib/env";
import { formatDate, formatInstant } from "@/lib/dates";
import { formatEuros, splitInstallments } from "@/lib/money";
import { getOfferView, WEEKDAYS } from "@/lib/offer-view";
import { createCampaign, generateSessions, newPriceVersion, offerStatusAction, saveGroup, saveOption, savePlan, saveVariant, updateOffer } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Offre" };

const euroInput = (c: number | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2).replace(".", ","));
function Sel({ name, value, options, id }: { name: string; value: string | null; options: [string, string][]; id?: string }) {
  return <select id={id ?? name} name={name} defaultValue={value ?? ""} className="input">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}
function In({ label, name, value, type = "text", hint, wide }: { label: string; name: string; value?: string | number | null; type?: string; hint?: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <label htmlFor={name} className="label">{label}</label>
      <input id={name} name={name} type={type} defaultValue={value ?? ""} className="input" aria-describedby={hint ? `${name}-h` : undefined} />
      {hint && <p id={`${name}-h`} className="hint mt-1">{hint}</p>}
    </div>
  );
}

export default async function OfferEditor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const view = await getOfferView(id, { byId: true });
  if (!view) notFound();
  const { offer, groups } = view;
  const allVariants = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.offerId, id)).orderBy(asc(schema.offerVariants.sortOrder));
  const prices = allVariants.length ? await db.select().from(schema.priceVersions).where(inArray(schema.priceVersions.variantId, allVariants.map((v) => v.id))).orderBy(desc(schema.priceVersions.validFrom)) : [];
  const options = await db.select().from(schema.offerOptions).where(eq(schema.offerOptions.offerId, id));
  const plans = await db.select().from(schema.paymentPlanOptions).where(eq(schema.paymentPlanOptions.offerId, id));
  const seasons = await db.select().from(schema.seasons).orderBy(desc(schema.seasons.createdAt));
  const coaches = await db.select().from(schema.users).where(isNotNull(schema.users.staffRole));
  const campaigns = await db.select().from(schema.campaigns).where(eq(schema.campaigns.offerId, id));
  const issues = await db.transaction((tx) => publicationIssues(tx, id));
  const [{ regs }] = await db.select({ regs: count() }).from(schema.registrations).where(eq(schema.registrations.offerId, id));
  const url = `${config.appUrl}/offres/${offer.slug}`;
  const isCamp = offer.kind === "CAMP";

  return (
    <div className="space-y-6">
      <Link href="/admin/offres" className="hint underline">← Offres</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-bold">{offer.title}</h1>
        <div className="flex items-center gap-2"><StatusBadge status={offer.status} />{!offer.inInitialScope && <span className="badge border-gray-300">Hors périmètre</span>}</div>
      </div>
      <Flash sp={sp} />
      {offer.sourceNote && <Notice tone="info" title={`Relevé du site${offer.sourceCapturedAt ? ` (${formatDate(offer.sourceCapturedAt)})` : ""}`}>{offer.sourceNote}{offer.sourceUrl && <> — <a href={offer.sourceUrl} className="underline" target="_blank" rel="noreferrer">source</a></>}</Notice>}
      {offer.memberDiscountNote && <Notice tone="info" title="Réduction membres">{offer.memberDiscountNote}</Notice>}

      <section id="publication" className="card space-y-3">
        <h2 className="font-heading text-xl font-bold">Publication</h2>
        {issues.length ? (
          <Notice tone="warning" title="Publication payante bloquée tant que ces points ne sont pas complétés"><ul className="list-disc pl-5">{issues.map((i) => <li key={i}>{i}</li>)}</ul></Notice>
        ) : <Notice tone="success" title="Offre complète : publiable." />}
        <form action={offerStatusAction} className="flex flex-wrap gap-2 items-end">
          <input type="hidden" name="offerId" value={id} />
          {offer.status !== "PUBLISHED" && <button name="op" value="publish" className="btn-primary btn-sm" disabled={issues.length > 0}>Publier</button>}
          {offer.status === "PUBLISHED" && <button name="op" value="unpublish" className="btn-secondary btn-sm">Dépublier</button>}
          {offer.status !== "DRAFT" && offer.status !== "ARCHIVED" && <button name="op" value="draft" className="btn-secondary btn-sm">Repasser en brouillon</button>}
          <button name="op" value="duplicate" className="btn-secondary btn-sm">Dupliquer</button>
          {offer.status !== "ARCHIVED" && <button name="op" value="archive" className="btn-secondary btn-sm">Archiver</button>}
          {offer.status === "DRAFT" && regs === 0 && <button name="op" value="delete" className="btn-danger btn-sm">Supprimer le brouillon</button>}
          <div className="w-full sm:w-auto"><label htmlFor="archivedNote" className="label">Message affiché si archivée</label><input id="archivedNote" name="archivedNote" defaultValue={offer.archivedNote ?? ""} className="input" /></div>
        </form>
        <p className="hint">{regs} inscription(s) liée(s). Une offre avec inscriptions ne peut être qu&apos;archivée (historique conservé).</p>
      </section>

      <section id="general" className="card">
        <h2 className="font-heading text-xl font-bold mb-3">Informations générales</h2>
        <form action={updateOffer} className="grid sm:grid-cols-2 gap-4">
          <input type="hidden" name="offerId" value={id} />
          <In label="Titre" name="title" value={offer.title} />
          <div><label htmlFor="seasonId" className="label">Saison</label><Sel name="seasonId" value={offer.seasonId} options={[["", "— À renseigner —"], ...seasons.map((s) => [s.id, s.name] as [string, string])]} /></div>
          <div><label htmlFor="kind" className="label">Type</label><Sel name="kind" value={offer.kind} options={[["SCHOOL", "École"], ["CAMP", "Stage (paiement en une fois)"], ["KIDS_CLUB", "Kids Club"], ["OTHER", "Autre"]]} /></div>
          <div><label htmlFor="category" className="label">Rubrique du catalogue</label><Sel name="category" value={offer.category ?? ""} options={[["", "Automatique"], ["tennis", "École de tennis"], ["stages", "Stages vacances"], ["padel", "Padel"]]} /></div>
          <div><label htmlFor="sport" className="label">Sport</label><Sel name="sport" value={offer.sport} options={[["TENNIS", "Tennis"], ["PADEL", "Padel"], ["DUO", "Duo"], ["MULTI", "Multi-activités"]]} /></div>
          <div><label htmlFor="audience" className="label">Public</label><Sel name="audience" value={offer.audience} options={[["CHILD", "Enfants / ados"], ["ADULT", "Adultes"], ["MIXED", "Tous"]]} /></div>
          <div><label htmlFor="placementMode" className="label">Mode d&apos;inscription</label><Sel name="placementMode" value={offer.placementMode} options={[["DIRECT", "Inscription directe dans un groupe"], ["REQUEST", "Demande de placement (club propose le groupe)"], ["INTEREST", "« Être informé » (sans paiement)"]]} /></div>
          <In label="Résumé" name="summary" value={offer.summary} wide />
          <div className="sm:col-span-2"><label htmlFor="description" className="label">Description</label><textarea id="description" name="description" rows={3} defaultValue={offer.description ?? ""} className="input" /></div>
          <In label="Prestations incluses" name="includes" value={offer.includes} wide />
          <In label="Niveaux proposés (séparés par des virgules)" name="levels" value={offer.levels.join(", ")} wide hint="Taxonomie éditable, pas une notation officielle." />
          <In label="Âge minimum" name="minAge" type="number" value={offer.minAge} />
          <In label="Âge maximum" name="maxAge" type="number" value={offer.maxAge} />
          <In label="Année de naissance min." name="minBirthYear" type="number" value={offer.minBirthYear} />
          <In label="Année de naissance max." name="maxBirthYear" type="number" value={offer.maxBirthYear} />
          <In label="Date de référence pour l'âge (sinon celle de la saison)" name="ageReferenceDate" type="date" value={offer.ageReferenceDate} wide />
          <div><label htmlFor="licenceRequirement" className="label">Licence</label><Sel name="licenceRequirement" value={offer.licenceRequirement} options={[["UNSET", "— À renseigner —"], ["REQUIRED", "Obligatoire"], ["OPTIONAL", "Facultative"], ["NOT_APPLICABLE", "Non applicable"]]} /></div>
          <div><label htmlFor="licenceSport" className="label">Grille de licence</label><Sel name="licenceSport" value={offer.licenceSport} options={[["", "—"], ["tennis", "tennis"], ["padel", "padel"]]} /></div>
          <In label="Minimum pour ouvrir un groupe" name="minParticipants" type="number" value={offer.minParticipants} />
          <div className="flex items-center gap-3 min-h-[44px]">
            <input id="allowInstallments" name="allowInstallments" type="checkbox" defaultChecked={offer.allowInstallments} disabled={isCamp} className="h-5 w-5" />
            <label htmlFor="allowInstallments" className="font-semibold">Paiement en plusieurs fois {isCamp && "(impossible pour un stage)"}</label>
          </div>
          <div className="sm:col-span-2"><label htmlFor="termsText" className="label">Conditions de l&apos;offre</label><textarea id="termsText" name="termsText" rows={3} defaultValue={offer.termsText ?? ""} className="input" /></div>
          <div className="sm:col-span-2"><label htmlFor="cancellationPolicy" className="label">Politique d&apos;annulation</label><textarea id="cancellationPolicy" name="cancellationPolicy" rows={3} defaultValue={offer.cancellationPolicy ?? ""} className="input" /></div>
          <In label="Photo (URL d'un fichier autorisé)" name="photoUrl" value={offer.photoUrl} wide />
          <input type="hidden" name="archivedNote" value={offer.archivedNote ?? ""} />
          <div className="sm:col-span-2"><button className="btn-primary">Enregistrer</button></div>
        </form>
      </section>

      <section id="variantes" className="card space-y-4">
        <h2 className="font-heading text-xl font-bold">Formules et tarifs</h2>
        <p className="hint">Un changement de prix crée une nouvelle version datée ; les inscriptions déjà engagées gardent leur prix figé. Composantes : une ligne par activité, format <code>TENNIS | Tennis 1 h | 60</code> (Duo ou 2 séances = plusieurs lignes, une inscription).</p>
        {allVariants.map((v) => {
          const vp = prices.filter((p) => p.variantId === v.id);
          return (
            <div key={v.id} className="rounded-xl border border-club-surface2 p-4 space-y-3">
              <form action={saveVariant} className="grid sm:grid-cols-4 gap-3">
                <input type="hidden" name="offerId" value={id} /><input type="hidden" name="variantId" value={v.id} />
                <In label="Libellé" name="label" value={v.label} />
                <In label="Format" name="format" value={v.format} />
                <div><label className="label" htmlFor={`unit-${v.id}`}>Unité</label><Sel id={`unit-${v.id}`} name="unit" value={v.unit} options={[["SEASON", "Saison"], ["WEEK", "Semaine"], ["DAY", "Jour"], ["MONTH", "Mois"], ["HOUR", "Heure"], ["ONCE", "Forfait"]]} /></div>
                <In label="Ordre" name="sortOrder" type="number" value={v.sortOrder} />
                <div className="sm:col-span-2"><label className="label" htmlFor={`c-${v.id}`}>Composantes</label><textarea id={`c-${v.id}`} name="components" rows={2} defaultValue={v.components.map((c) => `${c.sport} | ${c.label}${c.minutes ? ` | ${c.minutes}` : ""}`).join("\n")} className="input font-mono text-sm" /></div>
                <In label="Mention de prix" name="displayPriceNote" value={v.displayPriceNote} />
                <label className="flex items-center gap-2 min-h-[44px]"><input type="checkbox" name="active" defaultChecked={v.active} className="h-5 w-5" /> Active</label>
                <div className="sm:col-span-4"><button className="btn-secondary btn-sm">Enregistrer la formule</button></div>
              </form>
              <form action={newPriceVersion} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="offerId" value={id} /><input type="hidden" name="variantId" value={v.id} />
                <div><label className="label" htmlFor={`p-${v.id}`}>Nouveau prix (€)</label><input id={`p-${v.id}`} name="price" className="input w-32" placeholder="vide = à renseigner" /></div>
                <div><label className="label" htmlFor={`f-${v.id}`}>À partir du</label><input id={`f-${v.id}`} name="validFrom" type="date" className="input" /></div>
                <button className="btn-secondary btn-sm">Ajouter une version de prix</button>
              </form>
              <details><summary className="cursor-pointer text-sm font-semibold">Historique des prix ({vp.length})</summary>
                <ul className="text-sm mt-2">{vp.map((p) => <li key={p.id}>{formatInstant(p.validFrom)} : <strong>{formatEuros(p.amountCents)}</strong> {UNIT_LABEL[v.unit] ? `/ ${UNIT_LABEL[v.unit]}` : ""} — {p.source ?? ""}</li>)}</ul>
              </details>
            </div>
          );
        })}
        <details className="rounded-xl border border-dashed border-club-sky p-4"><summary className="cursor-pointer font-semibold">Ajouter une formule</summary>
          <form action={saveVariant} className="grid sm:grid-cols-4 gap-3 mt-3">
            <input type="hidden" name="offerId" value={id} />
            <In label="Libellé" name="label" /><In label="Format" name="format" />
            <div><label className="label" htmlFor="unit-new">Unité</label><Sel id="unit-new" name="unit" value={isCamp ? "WEEK" : "SEASON"} options={[["SEASON", "Saison"], ["WEEK", "Semaine"], ["DAY", "Jour"], ["MONTH", "Mois"], ["ONCE", "Forfait"]]} /></div>
            <In label="Prix (€)" name="price" />
            <div className="sm:col-span-2"><label className="label" htmlFor="c-new">Composantes</label><textarea id="c-new" name="components" rows={2} className="input font-mono text-sm" placeholder="TENNIS | Tennis 1 h | 60" /></div>
            <In label="Mention de prix" name="displayPriceNote" />
            <label className="flex items-center gap-2 min-h-[44px]"><input type="checkbox" name="active" defaultChecked className="h-5 w-5" /> Active</label>
            <div className="sm:col-span-4"><button className="btn-primary btn-sm">Ajouter</button></div>
          </form>
        </details>
      </section>

      <section id="options" className="card space-y-3">
        <h2 className="font-heading text-xl font-bold">Options et suppléments</h2>
        <p className="hint">Une option hebdomadaire n&apos;est proposée à la journée que si un tarif journalier est renseigné (aucun prorata automatique).</p>
        {[...options, null].map((o, i) => (
          <form key={o?.id ?? `new-${i}`} action={saveOption} className={`grid sm:grid-cols-6 gap-3 items-end rounded-xl border p-3 ${o ? "border-club-surface2" : "border-dashed border-club-sky"}`}>
            <input type="hidden" name="offerId" value={id} /><input type="hidden" name="optionId" value={o?.id ?? ""} />
            <In label="Code" name="code" value={o?.code} /><In label="Libellé" name="label" value={o?.label} />
            <div><label className="label" htmlFor={`ou-${i}`}>Unité</label><Sel id={`ou-${i}`} name="unit" value={o?.unit ?? "WEEK"} options={[["WEEK", "Semaine"], ["ONCE", "Forfait"], ["SEASON", "Saison"]]} /></div>
            <In label="Prix (€)" name="price" value={euroInput(o?.priceCents)} /><In label="Prix / jour (€)" name="dayPrice" value={euroInput(o?.dayPriceCents)} />
            <div className="space-y-1">
              <label className="flex items-center gap-2"><input type="checkbox" name="eligibleForDay" defaultChecked={o?.eligibleForDay} className="h-5 w-5" /> À la journée</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={o?.active ?? false} className="h-5 w-5" /> Active</label>
            </div>
            <div className="sm:col-span-6"><button className="btn-secondary btn-sm">{o ? "Enregistrer" : "Ajouter l'option"}</button></div>
          </form>
        ))}
      </section>

      <section id="echeanciers" className="card space-y-3">
        <h2 className="font-heading text-xl font-bold">Échéanciers</h2>
        {isCamp ? <Notice tone="info" title="Stage : paiement intégral en une fois. Les échéanciers sont ignorés." /> : (
          <>
            <p className="hint">La 1re échéance est réglée à la commande ; saisissez les dates des échéances suivantes. Montants répartis à l&apos;euro-centime près, l&apos;arrondi sur la dernière.</p>
            {[...plans, null].map((p, i) => (
              <form key={p?.id ?? "new"} action={savePlan} className={`grid sm:grid-cols-5 gap-3 items-end rounded-xl border p-3 ${p ? "border-club-surface2" : "border-dashed border-club-sky"}`}>
                <input type="hidden" name="offerId" value={id} /><input type="hidden" name="planId" value={p?.id ?? ""} />
                <In label="Libellé" name="label" value={p?.label} /><In label="Nb d'échéances" name="installmentCount" type="number" value={p?.installmentCount} />
                <In label="Dates échéances 2..n (AAAA-MM-JJ)" name="laterDueDates" value={p?.laterDueDates.join(", ")} /><In label="Frais (€)" name="fee" value={euroInput(p?.feeCents ?? 0)} />
                <label className="flex items-center gap-2 min-h-[44px]"><input type="checkbox" name="active" defaultChecked={p?.active ?? true} className="h-5 w-5" /> Actif</label>
                {p && allVariants[0] && <p className="hint sm:col-span-5">Exemple ({allVariants[0].label}) : {(() => { const c = prices.find((x) => x.variantId === allVariants[0].id)?.amountCents; return c == null ? "prix à renseigner" : splitInstallments(c + p.feeCents, p.installmentCount).map(formatEuros).join(" + "); })()}</p>}
                <div className="sm:col-span-5"><button className="btn-secondary btn-sm">{p ? "Enregistrer" : "Ajouter l'échéancier"}</button></div>
                {void i}
              </form>
            ))}
          </>
        )}
      </section>

      <section id="groupes" className="card space-y-4">
        <h2 className="font-heading text-xl font-bold">Groupes, créneaux et calendrier</h2>
        <p className="hint">La capacité maximale est un plafond ; le minimum d&apos;ouverture est indicatif. Un même groupe peut être vendu à la semaine et à la journée : ils consomment le même stock, date par date.</p>
        {[...groups, null].map((g, i) => (
          <div key={g?.id ?? "new"} className={`rounded-xl border p-4 space-y-3 ${g ? "border-club-surface2" : "border-dashed border-club-sky"}`}>
            {g && <p className="font-semibold"><Link className="underline" href={`/admin/groupes/${g.id}`}>{g.name}</Link> — {g.sessionCount} séance(s) à venir{g.firstDate ? ` (du ${formatDate(g.firstDate)} au ${formatDate(g.lastDate)})` : ""} · {g.remaining === null ? "capacité à renseigner" : `${g.remaining} place(s) restante(s)`}</p>}
            <form action={saveGroup} className="grid sm:grid-cols-6 gap-3 items-end">
              <input type="hidden" name="offerId" value={id} /><input type="hidden" name="groupId" value={g?.id ?? ""} />
              <In label="Nom" name="name" value={g?.name} />
              <div><label className="label" htmlFor={`gs-${i}`}>Activité</label><Sel id={`gs-${i}`} name="sport" value={g?.sport ?? ""} options={[["", "Toutes"], ["TENNIS", "Tennis"], ["PADEL", "Padel"], ["MULTI", "Multi"]]} /></div>
              <In label="Niveau" name="level" value={g?.level} />
              <div><label className="label" htmlFor={`gw-${i}`}>Jour</label><Sel id={`gw-${i}`} name="weekday" value={g?.weekday ? String(g.weekday) : ""} options={[["", "—"], ...WEEKDAYS.slice(1).map((w, k) => [String(k + 1), w] as [string, string])]} /></div>
              <In label="Début" name="startTime" type="time" value={g?.startTime} /><In label="Fin" name="endTime" type="time" value={g?.endTime} />
              <In label="Lieu" name="location" value={g?.location} /><In label="Période (stages)" name="periodLabel" value={g?.periodLabel} />
              <In label="Capacité min." name="capacityMin" type="number" value={g?.capacityMin} /><In label="Capacité max." name="capacityMax" type="number" value={g?.capacityMax} />
              <div><label className="label" htmlFor={`gc-${i}`}>Entraîneur</label><Sel id={`gc-${i}`} name="coachId" value={g?.coachId ?? ""} options={[["", "—"], ...coaches.map((c) => [c.id, `${c.firstName ?? ""} ${c.lastName ?? ""} ${c.email}`.trim()] as [string, string])]} /></div>
              <label className="flex items-center gap-2 min-h-[44px]"><input type="checkbox" name="open" defaultChecked={g?.open ?? true} className="h-5 w-5" /> Ouvert</label>
              <fieldset className="sm:col-span-6"><legend className="label">Formules vendues sur ce groupe</legend>
                <div className="flex flex-wrap gap-3">{allVariants.map((v) => <label key={v.id} className="flex items-center gap-2"><input type="checkbox" name="variantIds" value={v.id} defaultChecked={g ? g.variantIds.includes(v.id) : allVariants.length === 1} className="h-5 w-5" />{v.label}</label>)}</div>
              </fieldset>
              <div className="sm:col-span-6"><button className="btn-secondary btn-sm">{g ? "Enregistrer le groupe" : "Ajouter le groupe"}</button></div>
            </form>
            {g && (
              <form action={generateSessions} className="grid sm:grid-cols-5 gap-3 items-end border-t border-club-ice pt-3">
                <input type="hidden" name="groupId" value={g.id} />
                <In label="Du" name="from" type="date" /><In label="Au" name="to" type="date" />
                <In label="Ou dates précises" name="dates" hint="AAAA-MM-JJ séparées par des virgules (stages)" />
                <In label="Exclure en plus" name="exclude" hint="jours fériés, fermetures…" />
                <button className="btn-secondary btn-sm">Générer les séances</button>
              </form>
            )}
          </div>
        ))}
      </section>

      <section id="liens" className="card space-y-3">
        <h2 className="font-heading text-xl font-bold">Liens et QR codes</h2>
        <p className="hint">Le QR code ouvre la page de l&apos;offre sur mobile et ne contient aucune donnée personnelle. Aucun envoi automatique.</p>
        <ul className="space-y-3">
          {[["Lien général", `${url}?src=lien`, ""], ["QR code (affiche, flyer)", `${url}?src=qr`, ""], ...campaigns.map((c) => [`Campagne « ${c.name} »`, `${url}?src=qr&c=${c.code}`, c.code])].map(([label, link, code]) => (
            <li key={link} className="rounded-xl border border-club-surface2 p-3">
              <p className="font-semibold">{label}</p>
              <code className="block break-all text-sm my-1">{link}</code>
              <div className="flex flex-wrap gap-2">
                <a className="btn-secondary btn-sm" href={`/api/admin/qr?offer=${id}&format=svg${code ? `&c=${code}` : ""}`} download>QR SVG</a>
                <a className="btn-secondary btn-sm" href={`/api/admin/qr?offer=${id}&format=png${code ? `&c=${code}` : ""}`} download>QR PNG</a>
                <a className="btn-secondary btn-sm" href={link} target="_blank" rel="noreferrer">Ouvrir</a>
              </div>
            </li>
          ))}
        </ul>
        <form action={createCampaign} className="grid sm:grid-cols-4 gap-3 items-end">
          <input type="hidden" name="offerId" value={id} />
          <In label="Code campagne" name="code" /><In label="Nom" name="name" /><In label="Canal" name="channel" />
          <button className="btn-secondary btn-sm">Créer une campagne</button>
        </form>
        <Link href={`/admin/inscriptions/nouvelle?offre=${id}`} className="btn-primary btn-sm">Saisir une inscription pour cette offre</Link>
      </section>
    </div>
  );
}
