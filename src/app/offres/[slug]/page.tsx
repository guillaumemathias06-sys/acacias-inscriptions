import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, Dl } from "@/components/ui";
import { RegistrationForm, type FormOffer, type Prefill } from "@/components/RegistrationForm";
import { InterestForm } from "@/components/InterestForm";
import { accessibleHouseholdIds, getSession } from "@/lib/auth";
import { AUDIENCE_LABEL, CATEGORIES, KIND_LABEL, SPORT_LABEL, UNIT_LABEL, installmentsAllowed, offerCategory } from "@/lib/catalog";
import { formatDate } from "@/lib/dates";
import { formatEuros, splitInstallments } from "@/lib/money";
import { alternativesFor, getOfferView } from "@/lib/offer-view";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const v = await getOfferView((await params).slug);
  return { title: v?.offer.title ?? "Offre" };
}

export default async function OfferPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const view = await getOfferView(slug);
  if (!view || view.state === "draft") notFound();
  const { offer, season, variants, groups, options, plans, state } = view;

  if (state === "archived" || state === "closed") {
    const alts = await alternativesFor(offer.id, offer.sport);
    return (
      <div className="max-w-3xl">
        <h1 className="font-heading text-3xl font-bold mb-4">{offer.title}</h1>
        <Notice tone="warning" title={state === "archived" ? "Cette offre est terminée." : "Les inscriptions à cette offre sont fermées pour le moment."}>
          {offer.archivedNote ?? "Le lien ou le QR code que vous avez utilisé n'est plus actif. Voici d'autres offres ouvertes."}
        </Notice>
        {alts.length > 0 && (
          <ul className="mt-6 grid gap-3">
            {alts.map((a) => <li key={a.id}><Link href={`/offres/${a.slug}`} className="card block hover:ring-2 ring-club-sky font-semibold">{a.title} →</Link></li>)}
          </ul>
        )}
        <Link href="/offres" className="btn-secondary mt-6">Voir tout le catalogue</Link>
      </div>
    );
  }

  // Pré-remplissage : uniquement depuis un foyer auquel la session a accès
  const ctx = await getSession();
  const hh = await accessibleHouseholdIds(ctx);
  let prefill: Prefill | null = ctx && !ctx.scopeHouseholdId ? { loggedIn: true, accountEmail: ctx.user.email, participants: [], guardian: null } : null;
  if (hh.length) {
    const ps = await db.select().from(schema.participants).where(inArray(schema.participants.householdId, hh));
    const gs = ps.length ? await db.select().from(schema.guardianships).where(and(inArray(schema.guardianships.participantId, ps.map((p) => p.id)), eq(schema.guardianships.isPrimary, true))) : [];
    const g = gs[0];
    prefill = {
      loggedIn: !!ctx && !ctx.scopeHouseholdId,
      accountEmail: ctx?.user.email,
      participants: ps.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, email: p.email ?? "", phone: p.phone ?? "",
        address: { street: p.street ?? "", street2: p.street2 ?? "", postalCode: p.postalCode ?? "", city: p.city ?? "", country: p.country ?? "France" },
        emergencyContactName: p.emergencyContactName ?? "", emergencyContactPhone: p.emergencyContactPhone ?? "" })),
      guardian: g ? { firstName: g.firstName, lastName: g.lastName, relationship: g.relationship, email: g.email, phone: g.phone,
        address: { street: g.street ?? "", street2: g.street2 ?? "", postalCode: g.postalCode ?? "", city: g.city ?? "", country: g.country ?? "France" } } : null,
    };
  }

  const licenceRates = offer.seasonId && offer.licenceSport
    ? (await db.select().from(schema.licenceRates).where(and(eq(schema.licenceRates.seasonId, offer.seasonId), eq(schema.licenceRates.sport, offer.licenceSport), eq(schema.licenceRates.validated, true))))
        .map((r) => ({ label: r.label, minAge: r.minAge, maxAge: r.maxAge, amountCents: r.amountCents }))
    : [];
  const formOffer: FormOffer = {
    slug: offer.slug, title: offer.title, kind: offer.kind, audience: offer.audience, placementMode: offer.placementMode, licenceRequirement: offer.licenceRequirement, licenceSport: offer.licenceSport,
    levels: offer.levels.length ? offer.levels : ["Débutant", "Initiation", "Intermédiaire", "Confirmé", "Compétition", "Je ne sais pas"],
    ageReferenceDate: offer.ageReferenceDate ?? season?.ageReferenceDate ?? null,
    variants: variants.map((v) => ({ id: v.id, label: v.label, format: v.format, unit: v.unit, priceCents: v.price?.amountCents ?? null, note: v.displayPriceNote,
      components: v.components.length ? v.components : [{ sport: offer.sport === "DUO" ? "TENNIS" : (offer.sport as "TENNIS"), label: v.label }] })),
    groups: groups.filter((g) => g.open).map((g) => ({ id: g.id, name: g.name, sport: g.sport, level: g.level, schedule: g.schedule, location: g.location, periodLabel: g.periodLabel,
      remaining: g.remaining, variantIds: g.variantIds, firstDate: g.firstDate, lastDate: g.lastDate, sessionCount: g.sessionCount, days: g.days })),
    options: options.map((o) => ({ code: o.code, label: o.label, unit: o.unit, priceCents: o.priceCents, dayPriceCents: o.dayPriceCents, eligibleForDay: o.eligibleForDay, variantIds: o.variantIds })),
    licenceRates,
    termsText: offer.termsText, cancellationPolicy: offer.cancellationPolicy,
  };
  const src = sp.src === "qr" ? "qr" : sp.src === "lien" || sp.src === "link" ? "link" : undefined;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      <section aria-labelledby="offer-title" className="space-y-5">
        <Link href={`/offres?cat=${offerCategory(offer)}`} className="hint underline">← {CATEGORIES[offerCategory(offer)].label}</Link>
        <div className="flex flex-wrap gap-2">
          <span className="chip" style={{ background: CATEGORIES[offerCategory(offer)].soft, color: CATEGORIES[offerCategory(offer)].color }}>{CATEGORIES[offerCategory(offer)].label}</span>
          <span className="chip">{SPORT_LABEL[offer.sport]}</span><span className="chip">{KIND_LABEL[offer.kind]}</span><span className="chip">{AUDIENCE_LABEL[offer.audience]}</span>
        </div>
        <h1 id="offer-title" className="font-heading text-4xl font-bold" style={{ color: CATEGORIES[offerCategory(offer)].color }}>{offer.title}</h1>
        {offer.summary && <p className="text-lg text-club-muted">{offer.summary}</p>}
        <a href={state === "interest" ? "#interet" : "#inscription"} className="btn-primary lg:hidden">{state === "interest" ? "Être informé" : "S'inscrire"}</a>
        {offer.description && <p className="whitespace-pre-line">{offer.description}</p>}

        <div className="card space-y-4">
          <h2 className="font-heading text-xl font-bold">Formules et tarifs</h2>
          <ul className="divide-y divide-club-ice">
            {variants.map((v) => (
              <li key={v.id} className="py-3 flex items-start justify-between gap-4">
                <div><p className="font-semibold">{v.label}</p>{v.format && <p className="hint">{v.format}</p>}{v.displayPriceNote && <p className="hint">{v.displayPriceNote}</p>}</div>
                <p className="price whitespace-nowrap text-right">{formatEuros(v.price?.amountCents ?? null)}{v.price?.amountCents != null && UNIT_LABEL[v.unit] ? <span className="block text-sm font-semibold text-club-muted">par {UNIT_LABEL[v.unit].replace(/^l[ae'] ?/, "")}</span> : null}</p>
              </li>
            ))}
          </ul>
          {options.length > 0 && (
            <div><h3 className="font-semibold">Suppléments</h3>
              <ul className="hint">{options.map((o) => <li key={o.code}>{o.label} : {formatEuros(o.priceCents)} {o.unit === "WEEK" ? "/ semaine" : ""}{o.eligibleForDay && o.dayPriceCents !== null ? ` · ${formatEuros(o.dayPriceCents)} / jour` : ""}</li>)}</ul>
            </div>
          )}
          {offer.licenceRequirement !== "NOT_APPLICABLE" && offer.licenceRequirement !== "UNSET" && (
            <p className="hint">Licence {offer.licenceRequirement === "REQUIRED" ? "obligatoire" : "facultative"} en supplément si vous n&apos;en possédez pas déjà une pour la saison{licenceRates.length ? ` (${licenceRates.map((r) => `${r.label} : ${formatEuros(r.amountCents)}`).join(" ; ")})` : ""}.</p>
          )}
          <div className="rounded-xl bg-club-ice p-3 text-sm">
            <p className="font-semibold">Règlement</p>
            {installmentsAllowed(offer) && plans.length > 0 ? (
              <ul className="list-disc pl-5">
                <li>Comptant, ou</li>
                {plans.map((p) => <li key={p.id}>{p.label} : {p.installmentCount} échéances{p.feeCents ? `, frais ${formatEuros(p.feeCents)}` : ", sans frais"} (ex. pour {formatEuros(variants[0]?.price?.amountCents ?? null)} : {variants[0]?.price?.amountCents != null ? splitInstallments(variants[0].price.amountCents + p.feeCents, p.installmentCount).map(formatEuros).join(" + ") : "—"})</li>)}
              </ul>
            ) : <p>Paiement intégral en une seule fois.</p>}
          </div>
        </div>

        <div className="card">
          <h2 className="font-heading text-xl font-bold mb-3">Infos pratiques</h2>
          <Dl items={[
            ["Saison", season ? `${season.name}${season.startDate ? ` — du ${formatDate(season.startDate)} au ${formatDate(season.endDate)}` : ""}` : "À renseigner"],
            ["Âges", offer.minAge !== null || offer.maxAge !== null ? `${offer.minAge ?? "—"} à ${offer.maxAge ?? "—"} ans${formOffer.ageReferenceDate ? ` (au ${formatDate(formOffer.ageReferenceDate)})` : ""}` : offer.minBirthYear || offer.maxBirthYear ? `Né(e)s ${offer.minBirthYear ?? "…"}–${offer.maxBirthYear ?? "…"}` : "À renseigner"],
            ["Groupes", offer.placementMode === "REQUEST" ? "Attribués par la direction sportive selon le niveau et vos disponibilités" : `${groups.length} créneau(x)`],
            ...(offer.includes ? [["Inclus", offer.includes] as [string, string]] : []),
            ...(offer.minParticipants ? [["Ouverture d'un groupe", `à partir de ${offer.minParticipants} participants`] as [string, string]] : []),
          ]} />
          {groups.length > 0 && (
            <ul className="mt-4 grid gap-2">
              {groups.map((g) => (
                <li key={g.id} className="rounded-xl border border-club-surface2 p-3 text-sm">
                  <p className="font-semibold">{g.name}{g.level ? ` — ${g.level}` : ""}</p>
                  <p className="hint">{[g.periodLabel, g.schedule, g.location].filter(Boolean).join(" · ")}</p>
                  <p className="hint">{g.sessionCount ? `${g.sessionCount} séance(s) programmée(s) du ${formatDate(g.firstDate)} au ${formatDate(g.lastDate)}` : "Calendrier à venir"}
                    {offer.placementMode === "DIRECT" && g.remaining !== null ? ` · ${g.remaining === 0 ? "complet" : `${g.remaining} place(s)`}` : ""}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-label="Inscription" className="lg:sticky lg:top-4 self-start">
        {state === "interest" ? (
          <InterestForm offerSlug={offer.slug} offerTitle={offer.title} />
        ) : (
          <RegistrationForm offer={formOffer} prefill={prefill} source={{ src, campaign: sp.c }} />
        )}
      </section>
    </div>
  );
}
