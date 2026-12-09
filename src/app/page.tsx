import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { OfferCard } from "@/components/OfferCard";
import { PageTitle } from "@/components/ui";
import { groupAvailability, publicOffers, variantsWithPrices, DEFAULT_LEVELS } from "@/lib/catalog";
import { ageAt, birthYear, todayParis } from "@/lib/dates";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | undefined>>;

export default async function CatalogPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const offers = await publicOffers({ sport: sp.sport || undefined, audience: sp.public || undefined, kind: sp.type || undefined });
  const age = sp.age ? Number(sp.age) : null;
  const level = sp.niveau || null;
  const periode = (sp.periode || "").toLowerCase();
  const onlyAvailable = sp.dispo === "1";

  const rows = [];
  for (const o of offers) {
    if (level && !o.levels.includes(level)) continue;
    if (age !== null && !Number.isNaN(age)) {
      if (o.minAge !== null && age < o.minAge) continue;
      if (o.maxAge !== null && age > o.maxAge) continue;
      const by = new Date().getFullYear() - age;
      if (o.minBirthYear !== null && by < o.minBirthYear - 1) continue;
      if (o.maxBirthYear !== null && by > o.maxBirthYear + 1) continue;
    }
    const variants = await variantsWithPrices(db, o.id);
    const groups = await db.select().from(schema.groups).where(and(eq(schema.groups.offerId, o.id), eq(schema.groups.open, true)));
    if (periode && !groups.some((g) => (g.periodLabel ?? "").toLowerCase().includes(periode))) continue;
    const avail = await groupAvailability(db, groups.map((g) => g.id));
    const remainings = groups.map((g) => avail.get(g.id)?.remaining).filter((r): r is number => typeof r === "number");
    const remaining = o.placementMode === "DIRECT" && remainings.length ? Math.max(...remainings) : null;
    if (onlyAvailable && remaining === 0) continue;
    const priced = variants.filter((v) => v.price?.amountCents != null).sort((a, b) => a.price!.amountCents! - b.price!.amountCents!);
    const min = priced[0];
    rows.push({ o, remaining, formats: variants.map((v) => v.format ?? v.label), minPrice: min ? { cents: min.price!.amountCents, unit: min.unit, note: min.displayPriceNote } : null });
  }
  const periods = [...new Set((await db.select({ p: schema.groups.periodLabel }).from(schema.groups).innerJoin(schema.offers, eq(schema.offers.id, schema.groups.offerId))
    .where(inArray(schema.offers.status, ["PUBLISHED"]))).map((r) => r.p).filter(Boolean))] as string[];
  void ageAt; void birthYear; void todayParis;

  return (
    <>
      <PageTitle sub="Écoles de tennis et de padel, formules Duo et stages vacances. Consultez les offres librement : aucun compte n'est nécessaire pour découvrir le catalogue.">
        Inscriptions Les Acacias
      </PageTitle>

      <form method="get" className="card mb-8 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3 items-end" aria-label="Filtrer les offres">
        <div className="col-span-1">
          <label htmlFor="f-sport" className="label">Sport</label>
          <select id="f-sport" name="sport" defaultValue={sp.sport ?? ""} className="input">
            <option value="">Tous</option><option value="TENNIS">Tennis</option><option value="PADEL">Padel</option>
            <option value="DUO">Duo</option><option value="MULTI">Multi-activités</option>
          </select>
        </div>
        <div>
          <label htmlFor="f-public" className="label">Public</label>
          <select id="f-public" name="public" defaultValue={sp.public ?? ""} className="input">
            <option value="">Tous</option><option value="CHILD">Enfants / ados</option><option value="ADULT">Adultes</option>
          </select>
        </div>
        <div>
          <label htmlFor="f-type" className="label">Type</label>
          <select id="f-type" name="type" defaultValue={sp.type ?? ""} className="input">
            <option value="">Tous</option><option value="SCHOOL">École</option><option value="CAMP">Stage</option><option value="KIDS_CLUB">Kids Club</option>
          </select>
        </div>
        <div>
          <label htmlFor="f-age" className="label">Âge</label>
          <input id="f-age" name="age" type="number" min={2} max={99} inputMode="numeric" defaultValue={sp.age ?? ""} className="input" />
        </div>
        <div>
          <label htmlFor="f-niveau" className="label">Niveau</label>
          <select id="f-niveau" name="niveau" defaultValue={sp.niveau ?? ""} className="input">
            <option value="">Tous</option>{DEFAULT_LEVELS.map((l) => <option key={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="f-periode" className="label">Période</label>
          <select id="f-periode" name="periode" defaultValue={sp.periode ?? ""} className="input">
            <option value="">Toutes</option>{periods.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2 min-h-[44px]">
          <input id="f-dispo" type="checkbox" name="dispo" value="1" defaultChecked={onlyAvailable} className="h-5 w-5" />
          <label htmlFor="f-dispo" className="text-sm font-semibold">Places disponibles</label>
        </div>
        <button className="btn-primary">Filtrer</button>
      </form>

      {rows.length === 0 ? (
        <div className="card text-center">
          <p className="font-heading text-xl font-bold">Aucune offre ne correspond pour le moment.</p>
          <p className="hint mt-2">Les inscriptions ouvrent dès que le club publie la saison. Élargissez les filtres ou revenez bientôt.</p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => <OfferCard key={r.o.id} offer={r.o} minPrice={r.minPrice} formats={r.formats} remaining={r.remaining} />)}
        </div>
      )}
    </>
  );
}
