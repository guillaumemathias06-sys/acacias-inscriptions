import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { OfferCard } from "@/components/OfferCard";
import { CategoryTabs } from "@/components/CategoryTabs";
import { CATEGORIES, CATEGORY_ORDER, groupAvailability, offerCategory, publicOffers, variantsWithPrices, DEFAULT_LEVELS, type CategoryKey } from "@/lib/catalog";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | undefined>>;

export const metadata = { title: "Offres" };

export default async function CatalogPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const cat: CategoryKey = CATEGORY_ORDER.includes(sp.cat as CategoryKey) ? (sp.cat as CategoryKey) : "tennis";
  const all = await publicOffers({});
  const counts = Object.fromEntries(CATEGORY_ORDER.map((k) => [k, all.filter((o) => offerCategory(o) === k).length])) as Record<CategoryKey, number>;
  const offers = (await publicOffers({ audience: sp.public || undefined })).filter((o) => offerCategory(o) === cat);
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

  const c = CATEGORIES[cat];
  return (
    <>
      <h1 className="font-heading text-3xl sm:text-4xl font-bold mb-4">Nos offres</h1>
      <CategoryTabs active={cat} counts={counts} />
      <p className="mb-4 text-club-muted">{c.description}</p>

      <form method="get" className="card !p-4 mb-8 grid grid-cols-2 md:grid-cols-5 gap-3 items-end" aria-label="Affiner">
        <input type="hidden" name="cat" value={cat} />
        <div>
          <label htmlFor="f-public" className="label">Public</label>
          <select id="f-public" name="public" defaultValue={sp.public ?? ""} className="input">
            <option value="">Tous</option><option value="CHILD">Enfants / ados</option><option value="ADULT">Adultes</option>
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
        {cat === "stages" && (
          <div>
            <label htmlFor="f-periode" className="label">Vacances</label>
            <select id="f-periode" name="periode" defaultValue={sp.periode ?? ""} className="input">
              <option value="">Toutes</option>{periods.map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>
        )}
        <button className="btn text-white" style={{ background: c.color }}>Filtrer</button>
      </form>

      {rows.length === 0 ? (
        <div className="card text-center">
          <p className="font-heading text-xl font-bold">Aucune offre ne correspond pour le moment.</p>
          <p className="hint mt-2">Élargissez les filtres ou consultez les autres rubriques.</p>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => <OfferCard key={r.o.id} offer={r.o} minPrice={r.minPrice} formats={r.formats} remaining={r.remaining} />)}
        </div>
      )}
    </>
  );
}
