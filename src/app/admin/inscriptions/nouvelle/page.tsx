import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageTitle, Notice } from "@/components/ui";
import { RegistrationForm, type FormOffer } from "@/components/RegistrationForm";
import { requireStaff } from "@/lib/auth";
import { getOfferView } from "@/lib/offer-view";

export const dynamic = "force-dynamic";

export default async function StaffRegistration({ searchParams }: { searchParams: Promise<{ offre?: string }> }) {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  const { offre } = await searchParams;
  if (!offre || !/^[0-9a-f-]{36}$/.test(offre)) {
    const offers = await db.select().from(schema.offers).where(eq(schema.offers.inInitialScope, true));
    return (<><PageTitle>Saisie d&apos;une inscription par le club</PageTitle>
      <ul className="grid gap-2 sm:grid-cols-2">{offers.filter((o) => o.status !== "ARCHIVED").map((o) => <li key={o.id}><Link className="card block font-semibold hover:ring-2 ring-club-sky" href={`?offre=${o.id}`}>{o.title}</Link></li>)}</ul></>);
  }
  const view = await getOfferView(offre, { byId: true });
  if (!view) return <Notice tone="error" title="Offre introuvable" />;
  const { offer, season, variants, groups, options } = view;
  const rates = offer.seasonId && offer.licenceSport ? await db.select().from(schema.licenceRates).where(eq(schema.licenceRates.seasonId, offer.seasonId)) : [];
  const formOffer: FormOffer = {
    slug: offer.slug, title: offer.title, kind: offer.kind, audience: offer.audience, placementMode: offer.placementMode === "INTEREST" ? "REQUEST" : offer.placementMode, licenceRequirement: offer.licenceRequirement, licenceSport: offer.licenceSport,
    levels: offer.levels, ageReferenceDate: offer.ageReferenceDate ?? season?.ageReferenceDate ?? null,
    variants: variants.map((v) => ({ id: v.id, label: v.label, format: v.format, unit: v.unit, priceCents: v.price?.amountCents ?? null, note: v.displayPriceNote, components: v.components.length ? v.components : [{ sport: "TENNIS", label: v.label }] })),
    groups: groups.map((g) => ({ id: g.id, name: g.name, sport: g.sport, level: g.level, schedule: g.schedule, location: g.location, periodLabel: g.periodLabel, remaining: g.remaining, variantIds: g.variantIds, firstDate: g.firstDate, lastDate: g.lastDate, sessionCount: g.sessionCount, days: g.days })),
    options: options.map((o) => ({ code: o.code, label: o.label, unit: o.unit, priceCents: o.priceCents, dayPriceCents: o.dayPriceCents, eligibleForDay: o.eligibleForDay, variantIds: o.variantIds })),
    licenceRates: rates.filter((r) => r.sport === offer.licenceSport && r.validated).map((r) => ({ label: r.label, minAge: r.minAge, maxAge: r.maxAge, amountCents: r.amountCents })),
    termsText: offer.termsText, cancellationPolicy: offer.cancellationPolicy,
  };
  return (
    <div className="max-w-3xl">
      <PageTitle sub="Inscription saisie par le club (provenance « club »). Le règlement se fait ensuite depuis la fiche : encaissement manuel ou lien de paiement.">{offer.title}</PageTitle>
      <RegistrationForm offer={formOffer} prefill={null} source={{ src: "club" }} staffMode />
    </div>
  );
}
