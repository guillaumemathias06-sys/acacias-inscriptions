import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { db, schema, type DbOrTx } from "@/db";
import { todayParis } from "./dates";

export type Offer = typeof schema.offers.$inferSelect;
export type Variant = typeof schema.offerVariants.$inferSelect;

export const SPORT_LABEL: Record<string, string> = { TENNIS: "Tennis", PADEL: "Padel", DUO: "Duo tennis/padel", MULTI: "Multi-activités" };
export const KIND_LABEL: Record<string, string> = { SCHOOL: "École", CAMP: "Stage", KIDS_CLUB: "Kids Club", OTHER: "Autre" };
export const AUDIENCE_LABEL: Record<string, string> = { CHILD: "Enfants / ados", ADULT: "Adultes", MIXED: "Tous publics" };
export const STATUS_LABEL: Record<string, string> = { DRAFT: "Brouillon", PUBLISHED: "Publiée", UNPUBLISHED: "Dépubliée", ARCHIVED: "Archivée" };
export const UNIT_LABEL: Record<string, string> = { SEASON: "la saison", WEEK: "la semaine", DAY: "le jour", MONTH: "le mois", HOUR: "l'heure", ONCE: "" };
export const DEFAULT_LEVELS = ["Débutant", "Initiation", "Intermédiaire", "Confirmé", "Compétition", "Je ne sais pas"];

/** Stages : paiement intégral unique, quelle que soit la configuration. */
export function installmentsAllowed(offer: Pick<Offer, "kind" | "allowInstallments">) {
  return offer.kind !== "CAMP" && offer.allowInstallments;
}

export async function currentPrice(tx: DbOrTx, variantId: string, at = new Date()) {
  const [p] = await tx
    .select()
    .from(schema.priceVersions)
    .where(and(eq(schema.priceVersions.variantId, variantId), lte(schema.priceVersions.validFrom, at)))
    .orderBy(desc(schema.priceVersions.validFrom), desc(schema.priceVersions.createdAt))
    .limit(1);
  return p ?? null;
}

export async function variantsWithPrices(tx: DbOrTx, offerId: string) {
  const vs = await tx.select().from(schema.offerVariants)
    .where(and(eq(schema.offerVariants.offerId, offerId), eq(schema.offerVariants.active, true)))
    .orderBy(asc(schema.offerVariants.sortOrder));
  return Promise.all(vs.map(async (v) => ({ ...v, price: await currentPrice(tx, v.id) })));
}

/** Capacité restante d'un groupe = minimum sur ses séances futures. */
export async function groupAvailability(tx: DbOrTx, groupIds: string[]) {
  if (groupIds.length === 0) return new Map<string, { remaining: number | null; sessions: number }>();
  const today = todayParis();
  const rows = await tx.execute<{ group_id: string; capacity_max: number | null; sessions: number; max_used: number }>(sql`
    select g.id as group_id, g.capacity_max,
      count(s.id)::int as sessions,
      coalesce(max(used.n), 0)::int as max_used
    from groups g
    left join activity_sessions s on s.group_id = g.id and s.cancelled = false and s.date >= ${today}
    left join lateral (
      select count(*)::int as n from seat_reservations r
      where r.session_id = s.id and (r.status = 'CONFIRMED' or (r.status = 'HOLD' and r.expires_at > now()))
    ) used on true
    where g.id in (${sql.join(groupIds.map((g) => sql`${g}`), sql`, `)})
    group by g.id, g.capacity_max`);
  const m = new Map<string, { remaining: number | null; sessions: number }>();
  for (const r of rows.rows) {
    m.set(r.group_id, { remaining: r.capacity_max === null ? null : Math.max(0, r.capacity_max - r.max_used), sessions: r.sessions });
  }
  return m;
}

/** Contrôles bloquant la publication payante d'une offre. */
export async function publicationIssues(tx: DbOrTx, offerId: string): Promise<string[]> {
  const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.id, offerId));
  if (!offer) return ["Offre introuvable"];
  const issues: string[] = [];
  if (!offer.inInitialScope) issues.push("Offre hors périmètre de la première version.");
  if (offer.placementMode === "INTEREST") return issues; // « Être informé » : aucun paiement
  if (!offer.seasonId) issues.push("Saison non renseignée.");
  else {
    const [season] = await tx.select().from(schema.seasons).where(eq(schema.seasons.id, offer.seasonId));
    if (!season?.startDate || !season?.endDate) issues.push("Dates de saison à renseigner.");
  }
  if (!offer.termsText?.trim()) issues.push("Conditions d'inscription à renseigner.");
  if (!offer.cancellationPolicy?.trim()) issues.push("Politique d'annulation à renseigner.");
  if (offer.licenceRequirement === "UNSET") issues.push("Règle de licence (obligatoire / facultative / non applicable) à renseigner.");
  if (offer.licenceRequirement !== "UNSET" && offer.licenceRequirement !== "NOT_APPLICABLE") {
    const rates = await tx.select().from(schema.licenceRates).where(eq(schema.licenceRates.seasonId, offer.seasonId ?? sql`null`));
    const usable = rates.filter((r) => r.sport === (offer.licenceSport ?? "") && r.validated && r.amountCents !== null);
    if (usable.length === 0) issues.push("Grille de licences validée manquante pour ce sport et cette saison.");
  }
  if (offer.minAge === null && offer.maxAge === null && offer.minBirthYear === null && offer.maxBirthYear === null)
    issues.push("Critères d'âge ou d'années de naissance à renseigner.");
  if (!offer.ageReferenceDate && offer.seasonId) {
    const [season] = await tx.select().from(schema.seasons).where(eq(schema.seasons.id, offer.seasonId));
    if (!season?.ageReferenceDate) issues.push("Date de référence pour l'âge à renseigner (offre ou saison).");
  }
  const variants = await variantsWithPrices(tx, offerId);
  if (variants.length === 0) issues.push("Aucune variante tarifaire active.");
  for (const v of variants) if (v.price?.amountCents == null) issues.push(`Prix à renseigner : ${v.label}.`);
  const groups = await tx.select().from(schema.groups).where(eq(schema.groups.offerId, offerId));
  // Demande de placement : les groupes sont créés par la direction sportive au moment du placement.
  if (groups.length === 0 && offer.placementMode === "DIRECT") issues.push("Aucun groupe / créneau configuré.");
  for (const g of groups) if (g.capacityMax === null) issues.push(`Capacité maximale à renseigner : ${g.name}.`);
  if (groups.length) {
    const avail = await groupAvailability(tx, groups.map((g) => g.id));
    for (const g of groups) if ((avail.get(g.id)?.sessions ?? 0) === 0) issues.push(`Calendrier (séances datées) à générer : ${g.name}.`);
  }
  if (offer.allowInstallments && offer.kind !== "CAMP") {
    const plans = await tx.select().from(schema.paymentPlanOptions).where(and(eq(schema.paymentPlanOptions.offerId, offerId), eq(schema.paymentPlanOptions.active, true)));
    for (const p of plans) if (p.laterDueDates.length !== p.installmentCount - 1) issues.push(`Échéancier « ${p.label} » : dates incomplètes.`);
  }
  return issues;
}

export async function publicOffers(filters: { sport?: string; audience?: string; kind?: string }) {
  const conds = [eq(schema.offers.status, "PUBLISHED"), eq(schema.offers.inInitialScope, true)];
  if (filters.sport) conds.push(eq(schema.offers.sport, filters.sport as never));
  if (filters.audience) conds.push(inArray(schema.offers.audience, [filters.audience as never, "MIXED"]));
  if (filters.kind) conds.push(eq(schema.offers.kind, filters.kind as never));
  return db.select().from(schema.offers).where(and(...conds)).orderBy(asc(schema.offers.kind), asc(schema.offers.title));
}

// ───────── Rubriques du catalogue ─────────
export type CategoryKey = "tennis" | "stages" | "padel";
export const CATEGORIES: Record<CategoryKey, { label: string; short: string; description: string; color: string; soft: string; border: string }> = {
  tennis: { label: "École de tennis", short: "Tennis", description: "Baby tennis, Galaxie, Club Junior, compétition et formules Duo.", color: "#1C3FB0", soft: "#E6EEFF", border: "#BFD6FF" },
  stages: { label: "Stages vacances", short: "Stages", description: "Demi-journée, journée multi-activités et stages compétition pendant les vacances.", color: "#B3410E", soft: "#FFF1E8", border: "#F6C3A4" },
  padel: { label: "Padel", short: "Padel", description: "École de padel jeunes, cours collectifs adultes et stages padel.", color: "#0B6B4A", soft: "#E7F6EF", border: "#A6DCC4" },
};
export const CATEGORY_ORDER: CategoryKey[] = ["tennis", "stages", "padel"];

/** Rubrique d'une offre : valeur choisie en administration, sinon déduite (stage → Stages, padel → Padel, sinon Tennis). */
export function offerCategory(o: Pick<Offer, "category" | "kind" | "sport">): CategoryKey {
  if (o.category === "tennis" || o.category === "stages" || o.category === "padel") return o.category;
  if (o.sport === "PADEL") return "padel";
  if (o.kind === "CAMP") return "stages";
  return "tennis";
}
