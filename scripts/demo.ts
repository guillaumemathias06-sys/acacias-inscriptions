/**
 * Données de DÉMONSTRATION (environnement de test uniquement) : une saison « DÉMO », des créneaux et
 * capacités fictifs, pour essayer le parcours. Refusé en production. Ne pas confondre avec le catalogue réel.
 */
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";
import { addDays, isoWeekday, parisToUtc, todayParis } from "../src/lib/dates";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusé en production.");
  const today = todayParis();
  const [season] = await db.insert(schema.seasons).values({ name: "DÉMO — saison fictive", startDate: today, endDate: addDays(today, 200), ageReferenceDate: `${today.slice(0, 4)}-12-31`, status: "ACTIVE", notes: "Données fictives de démonstration." })
    .onConflictDoNothing().returning();
  if (!season) { console.log("Démo déjà présente."); return pool.end(); }
  await db.insert(schema.licenceRates).values([
    { seasonId: season.id, sport: "tennis", label: "6 ans et moins", maxAge: 6, amountCents: 1300, validated: true, ageRuleNote: "DÉMO" },
    { seasonId: season.id, sport: "tennis", label: "7–18 ans", minAge: 7, maxAge: 18, amountCents: 2300, validated: true, ageRuleNote: "DÉMO" },
    { seasonId: season.id, sport: "tennis", label: "Plus de 18 ans", minAge: 19, amountCents: 3300, validated: true, ageRuleNote: "DÉMO" },
  ]);
  const conf = { seasonId: season.id, termsText: "DÉMO — conditions fictives à remplacer.", cancellationPolicy: "DÉMO — politique fictive à remplacer.", status: "PUBLISHED" as const };
  const weekly = (weekday: number, n: number) => { const out: string[] = []; for (let d = addDays(today, 1); out.length < n; d = addDays(d, 1)) if (isoWeekday(d) === weekday) out.push(d); return out; };
  async function group(offerSlug: string, name: string, cap: number, dates: string[], start: string, end: string, extra: Partial<typeof schema.groups.$inferInsert> = {}) {
    const [o] = await db.select().from(schema.offers).where(eq(schema.offers.slug, offerSlug));
    const vs = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.offerId, o.id));
    const [g] = await db.insert(schema.groups).values({ offerId: o.id, name, capacityMax: cap, startTime: start, endTime: end, location: "Court DÉMO", ...extra }).returning();
    await db.insert(schema.groupVariants).values(vs.filter((v) => !extra.sport || v.components.some((c) => c.sport === extra.sport) || vs.length === 1).map((v) => ({ groupId: g.id, variantId: v.id })));
    await db.insert(schema.activitySessions).values(dates.map((d) => ({ groupId: g.id, date: d, startsAt: parisToUtc(d, start), endsAt: parisToUtc(d, end) })));
  }
  // Galaxie tennis : inscription directe, échéancier 3 fois
  await db.update(schema.offers).set({ ...conf, minAge: 6, maxAge: 9, placementMode: "DIRECT", licenceRequirement: "REQUIRED", licenceSport: "tennis", summary: "DÉMO — tennis 6–9 ans." }).where(eq(schema.offers.slug, "galaxie-tennis"));
  await group("galaxie-tennis", "Mercredi 14 h (DÉMO)", 8, weekly(3, 28), "14:00", "15:00", { weekday: 3, level: "Débutant" });
  await group("galaxie-tennis", "Samedi 10 h (DÉMO)", 1, weekly(6, 28), "10:00", "11:00", { weekday: 6, level: "Intermédiaire" });
  const [gal] = await db.select().from(schema.offers).where(eq(schema.offers.slug, "galaxie-tennis"));
  await db.insert(schema.paymentPlanOptions).values({ offerId: gal.id, label: "3 fois sans frais (DÉMO)", installmentCount: 3, laterDueDates: [addDays(today, 30), addDays(today, 60)] });
  // Club Junior : demande de placement
  await db.update(schema.offers).set({ ...conf, minAge: 9, maxAge: 18, placementMode: "REQUEST", licenceRequirement: "REQUIRED", licenceSport: "tennis" }).where(eq(schema.offers.slug, "club-junior-tennis"));
  await group("club-junior-tennis", "Lundi 17 h 30 (DÉMO)", 6, weekly(1, 28), "17:30", "19:00", { weekday: 1 });
  // Cours collectifs padel adultes
  await db.update(schema.offers).set({ ...conf, minAge: 18, maxAge: 99, placementMode: "DIRECT", licenceRequirement: "NOT_APPLICABLE" }).where(eq(schema.offers.slug, "cours-collectifs-padel-adultes"));
  await group("cours-collectifs-padel-adultes", "Jeudi 19 h (DÉMO)", 4, weekly(4, 28), "19:00", "20:30", { weekday: 4 });
  // Stage journée multi-activités + stage à la journée sur le même groupe (stock partagé)
  const s0 = addDays(today, 14); const days = Array.from({ length: 5 }, (_, i) => addDays(s0, i));
  await db.update(schema.offers).set({ ...conf, minAge: 6, maxAge: 14, placementMode: "DIRECT", licenceRequirement: "NOT_APPLICABLE" }).where(eq(schema.offers.slug, "stage-journee-multi-activites"));
  const [multi] = await db.select().from(schema.offers).where(eq(schema.offers.slug, "stage-journee-multi-activites"));
  await db.update(schema.offerOptions).set({ active: true }).where(and(eq(schema.offerOptions.offerId, multi.id), eq(schema.offerOptions.code, "repas-gouter")));
  const [dayVariant] = await db.insert(schema.offerVariants).values({ offerId: multi.id, label: "Journée isolée (DÉMO)", format: "10 h–17 h", unit: "DAY", components: [{ sport: "MULTI", label: "Stage multi-activités" }], sortOrder: 1 }).returning();
  await db.insert(schema.priceVersions).values({ variantId: dayVariant.id, amountCents: 5000, source: "DÉMO" });
  await group("stage-journee-multi-activites", "Semaine DÉMO", 3, days, "10:00", "17:00", { periodLabel: "Vacances DÉMO" });
  // Stage padel adultes : « Être informé »
  await db.update(schema.offers).set({ status: "PUBLISHED", seasonId: season.id }).where(eq(schema.offers.slug, "stage-padel-adultes"));
  console.log("Démo créée : 5 offres publiées sur une saison fictive.");
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
