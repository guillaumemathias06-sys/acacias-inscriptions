/**
 * Catalogue initial relevé sur le site public le 9 décembre 2026.
 * Tout est importé EN BROUILLON : saison, créneaux, capacités, âges, licences et conditions
 * restent à valider par le club. Une information manquante reste null (« à renseigner »).
 * Idempotent : une offre déjà présente (même slug) n'est pas modifiée.
 */
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db";

const CAPTURED = "2026-12-09";
const SITE = "https://les-acacias-tennis-padel-foot.com";
const SRC = {
  tennis: `${SITE}/ecoledetennis/`,
  padel: `${SITE}/ecoledepadel/`,
  ecoles: `${SITE}/ecole-de-tennis-et-padel/`,
  stages: `${SITE}/stages-vacances/`,
  home: `${SITE}/`,
};
const SCHOOL_NOTE = "Le site annonce au moins 28 séances, du 17 septembre au 20 juin, hors vacances scolaires (année non précisée). À contrôler avec le calendrier configuré.";
type C = { sport: "TENNIS" | "PADEL" | "MULTI"; label: string; minutes?: number };
type V = { label: string; format: string; price: number | null; unit?: "SEASON" | "WEEK" | "DAY" | "MONTH" | "HOUR" | "ONCE"; components?: C[]; note?: string };
type O = {
  slug: string; title: string; sport: "TENNIS" | "PADEL" | "DUO" | "MULTI"; audience: "CHILD" | "ADULT" | "MIXED";
  kind: "SCHOOL" | "CAMP" | "KIDS_CLUB" | "OTHER"; placement?: "DIRECT" | "REQUEST" | "INTEREST"; scope?: boolean;
  summary?: string; includes?: string; sourceUrl: string; sourceNote?: string; minParticipants?: number; licenceSport?: string;
  installments?: boolean; memberDiscountNote?: string; variants: V[]; options?: { code: string; label: string; unit: "WEEK"; price: number }[];
};

const T = (m: number): C => ({ sport: "TENNIS", label: `Tennis ${m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}` : `${m} min`}`, minutes: m });
const P = (m: number): C => ({ sport: "PADEL", label: `Padel ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}`, minutes: m });
const PP: C = { sport: "MULTI", label: "Préparation physique 1 h", minutes: 60 };

const offers: O[] = [
  // ── École de tennis ──
  { slug: "baby-tennis", title: "Baby tennis", sport: "TENNIS", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.tennis, licenceSport: "tennis", installments: true,
    sourceNote: `Années de naissance affichées : 2021–2022 (ne pas réutiliser automatiquement). ${SCHOOL_NOTE}`,
    variants: [{ label: "1 séance / semaine", format: "1 séance de 45 min", price: 15000, components: [T(45)] }] },
  { slug: "galaxie-tennis", title: "Galaxie tennis", sport: "TENNIS", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.tennis, licenceSport: "tennis", installments: true,
    sourceNote: `Années de naissance affichées : 2018–2020. ${SCHOOL_NOTE}`,
    variants: [
      { label: "1 séance / semaine", format: "1 séance de 1 h", price: 22000, components: [T(60)] },
      { label: "2 séances / semaine", format: "2 séances de 1 h", price: 40000, components: [{ ...T(60), label: "Tennis 1 h — séance 1" }, { ...T(60), label: "Tennis 1 h — séance 2" }] },
    ] },
  { slug: "club-junior-tennis", title: "Club Junior tennis", sport: "TENNIS", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.tennis, licenceSport: "tennis", installments: true,
    sourceNote: `Années de naissance affichées : 2007–2017. ${SCHOOL_NOTE}`,
    variants: [
      { label: "1 séance / semaine", format: "1 séance de 1 h 30", price: 33000, components: [T(90)] },
      { label: "2 séances / semaine", format: "2 séances de 1 h 30", price: 60000, components: [{ ...T(90), label: "Tennis 1 h 30 — séance 1" }, { ...T(90), label: "Tennis 1 h 30 — séance 2" }] },
    ] },
  { slug: "competition-tennis", title: "Compétition tennis", sport: "TENNIS", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.tennis, licenceSport: "tennis", installments: true,
    sourceNote: SCHOOL_NOTE,
    variants: [
      { label: "1 séance + préparation physique", format: "1 séance de 1 h 30 + 1 h de préparation physique", price: 45000, components: [T(90), PP] },
      { label: "2 séances + préparation physique", format: "2 séances de 1 h 30 + 1 h de préparation physique", price: 84000, components: [{ ...T(90), label: "Tennis 1 h 30 — séance 1" }, { ...T(90), label: "Tennis 1 h 30 — séance 2" }, PP] },
    ] },
  // ── École de padel ──
  { slug: "ecole-de-padel", title: "École de padel", sport: "PADEL", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.padel, licenceSport: "padel", installments: true,
    sourceNote: `Jeunes, séances de 1 h (fréquence non précisée sur le site). ${SCHOOL_NOTE}`,
    variants: [{ label: "Saison", format: "Séances de 1 h", price: 30000, components: [P(60)] }] },
  { slug: "club-padel", title: "Club Padel", sport: "PADEL", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.padel, licenceSport: "padel", installments: true, minParticipants: 6,
    sourceNote: `Minimum de six enfants pour constituer un groupe (pas une capacité maximale). Fréquence non précisée. ${SCHOOL_NOTE}`,
    variants: [{ label: "Saison", format: "Séances de 1 h 30", price: 42000, components: [P(90)] }] },
  { slug: "competition-padel", title: "Compétition padel", sport: "PADEL", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.padel, licenceSport: "padel", installments: true,
    sourceNote: SCHOOL_NOTE,
    variants: [
      { label: "1 séance / semaine", format: "1 séance de 1 h 30", price: 45000, components: [P(90)] },
      { label: "2 séances / semaine", format: "2 séances de 1 h 30", price: 84000, components: [{ ...P(90), label: "Padel 1 h 30 — séance 1" }, { ...P(90), label: "Padel 1 h 30 — séance 2" }] },
    ] },
  { slug: "cours-collectifs-padel-adultes", title: "Cours collectifs padel adultes", sport: "PADEL", audience: "ADULT", kind: "SCHOOL", sourceUrl: SRC.padel, licenceSport: "padel", installments: true,
    sourceNote: `Séances de 1 h 30 (fréquence non précisée). ${SCHOOL_NOTE}`,
    variants: [{ label: "Saison", format: "Séances de 1 h 30", price: 60000, components: [P(90)] }] },
  // ── Duo ──
  { slug: "duo-jeunes", title: "Duo jeunes tennis + padel", sport: "DUO", audience: "CHILD", kind: "SCHOOL", sourceUrl: SRC.ecoles, licenceSport: "tennis", installments: true,
    sourceNote: SCHOOL_NOTE,
    variants: [
      { label: "1 h tennis + 1 h padel", format: "1 h tennis + 1 h padel", price: 40000, components: [T(60), P(60)] },
      { label: "1 h 30 tennis + 1 h padel", format: "1 h 30 tennis + 1 h padel", price: 60000, components: [T(90), P(60)] },
    ] },
  { slug: "duo-adultes", title: "Duo adultes tennis + padel", sport: "DUO", audience: "ADULT", kind: "SCHOOL", sourceUrl: SRC.ecoles, licenceSport: "tennis", installments: true,
    sourceNote: SCHOOL_NOTE,
    variants: [{ label: "1 h 30 tennis + 1 h 30 padel", format: "1 h 30 tennis + 1 h 30 padel", price: 95000, components: [T(90), P(90)] }] },
  // ── Kids Club (brouillon, activable par l'administration) ──
  { slug: "kids-club-mercredi", title: "Kids Club du mercredi", sport: "MULTI", audience: "CHILD", kind: "KIDS_CLUB", sourceUrl: SRC.home, installments: true,
    summary: "Tennis et multi-activités le mercredi.",
    sourceNote: "Affiché : 65 €/mois sur 10 mois (demi-journée, goûter) ; 149 €/mois sur 10 mois (journée, repas). Engagement total 650 € / 1 490 € sous réserve de validation des conditions. Ne pas présenter comme abonnement résiliable chaque mois sans contrat retenu.",
    variants: [
      { label: "Demi-journée (9 h–12 h ou 14 h–17 h)", format: "Mercredi 9 h–12 h ou 14 h–17 h ; tennis, multi-activités, goûter", price: 65000, components: [{ sport: "MULTI", label: "Kids Club demi-journée" }], note: "65 €/mois sur 10 mois — engagement total 650 €" },
      { label: "Journée (9 h–17 h)", format: "Mercredi 9 h–17 h ; tennis, multi-activités et repas", price: 149000, components: [{ sport: "MULTI", label: "Kids Club journée" }], note: "149 €/mois sur 10 mois — engagement total 1 490 €" },
    ] },
  // ── Stages ──
  { slug: "stage-demi-journee-tennis", title: "Stage demi-journée tennis", sport: "TENNIS", audience: "CHILD", kind: "CAMP", placement: "DIRECT", sourceUrl: SRC.stages,
    sourceNote: "10 h–12 h. Site : stages enfants de 4 à 18 ans, accueil dès 8 h 30 (coût éventuel non précisé), périodes Toussaint, Noël, hiver, printemps, été. Âges autorisés par formule à vérifier.",
    variants: [{ label: "Semaine", format: "10 h–12 h", price: 10000, unit: "WEEK", components: [{ sport: "TENNIS", label: "Stage tennis 10 h–12 h" }] }],
    options: [{ code: "repas-gouter", label: "Repas et goûter", unit: "WEEK", price: 5500 }] },
  { slug: "stage-journee-multi-activites", title: "Stage journée multi-activités", sport: "MULTI", audience: "CHILD", kind: "CAMP", placement: "DIRECT", sourceUrl: SRC.stages,
    sourceNote: "10 h–17 h, tennis ou padel le matin, activités l'après-midi. Accueil dès 8 h 30 annoncé (coût non précisé).",
    variants: [{ label: "Semaine", format: "10 h–17 h", price: 16000, unit: "WEEK", components: [{ sport: "MULTI", label: "Stage multi-activités 10 h–17 h" }] }],
    options: [{ code: "repas-gouter", label: "Repas et goûter", unit: "WEEK", price: 5500 }] },
  { slug: "stage-a-la-journee", title: "Stage à la journée", sport: "MULTI", audience: "CHILD", kind: "CAMP", placement: "DIRECT", sourceUrl: SRC.stages,
    sourceNote: "Affiché : 7–18 ans, 50 €/jour. L'option repas est un prix hebdomadaire : tarif journalier à renseigner avant de la proposer.",
    variants: [{ label: "Journée", format: "Journée", price: 5000, unit: "DAY", components: [{ sport: "MULTI", label: "Stage à la journée" }] }],
    options: [{ code: "repas-gouter", label: "Repas et goûter", unit: "WEEK", price: 5500 }] },
  { slug: "stage-competition", title: "Stage compétition", sport: "TENNIS", audience: "CHILD", kind: "CAMP", placement: "DIRECT", sourceUrl: SRC.stages,
    sourceNote: "Affiché : 7–18 ans, entraînements et accompagnement en tournoi, 310 €/semaine.",
    variants: [{ label: "Semaine", format: "Entraînements et accompagnement en tournoi", price: 31000, unit: "WEEK", components: [{ sport: "TENNIS", label: "Stage compétition" }] }],
    options: [{ code: "repas-gouter", label: "Repas et goûter", unit: "WEEK", price: 5500 }] },
  { slug: "stage-padel-adultes", title: "Stage padel adultes", sport: "PADEL", audience: "ADULT", kind: "CAMP", placement: "INTEREST", sourceUrl: SRC.stages,
    sourceNote: "En soirée pendant les vacances. Tarif et horaires non affichés.",
    variants: [{ label: "Stage", format: "En soirée pendant les vacances", price: null, unit: "WEEK", components: [{ sport: "PADEL", label: "Stage padel adultes" }] }] },
  // ── Hors périmètre initial (désactivées, non vendues) ──
  { slug: "tennis-adultes-collectif", title: "Tennis adultes collectif", sport: "TENNIS", audience: "ADULT", kind: "SCHOOL", scope: false, sourceUrl: SRC.tennis, licenceSport: "tennis",
    memberDiscountNote: "Réduction affichée de 110 € pour les membres sur cette offre (ne pas étendre à d'autres offres).",
    variants: [{ label: "Groupe de 4", format: "Groupe de 4", price: 45000 }, { label: "Groupe de 6", format: "Groupe de 6", price: 38000 }] },
  { slug: "tennis-adultes-competition", title: "Tennis adultes compétition", sport: "TENNIS", audience: "ADULT", kind: "SCHOOL", scope: false, sourceUrl: SRC.tennis, licenceSport: "tennis",
    memberDiscountNote: "Réduction affichée de 110 € pour les membres sur cette offre (ne pas étendre à d'autres offres).",
    variants: [{ label: "Groupe de 4", format: "Groupe de 4", price: 84000 }, { label: "Groupe de 6", format: "Groupe de 6", price: 70000 }] },
  { slug: "cours-particulier-tennis", title: "Cours particulier tennis", sport: "TENNIS", audience: "MIXED", kind: "OTHER", scope: false, sourceUrl: SRC.tennis,
    variants: [{ label: "1 heure", format: "1 h", price: 4000, unit: "HOUR" }] },
  { slug: "abonnement-padel-heures-creuses", title: "Abonnement padel heures creuses", sport: "PADEL", audience: "ADULT", kind: "OTHER", scope: false, sourceUrl: SRC.padel,
    variants: [{ label: "Annuel", format: "Lundi–vendredi 9 h–17 h", price: 50000, unit: "SEASON" }] },
  { slug: "cours-prives-padel", title: "Cours privés padel", sport: "PADEL", audience: "MIXED", kind: "OTHER", scope: false, sourceUrl: SRC.padel,
    variants: [
      { label: "Individuel 1 h", format: "1 h", price: 5000, unit: "HOUR" },
      { label: "Individuel 1 h 30", format: "1 h 30", price: 7000, unit: "ONCE" },
      { label: "Pack 10 séances de 1 h", format: "10 × 1 h", price: 45000, unit: "ONCE" },
      { label: "À deux — 1 h (par personne)", format: "1 h", price: 3000, unit: "ONCE" },
      { label: "À deux — 1 h 30 (par personne)", format: "1 h 30", price: 3500, unit: "ONCE" },
      { label: "À trois — 1 h (par personne)", format: "1 h", price: 2500, unit: "ONCE" },
      { label: "À trois — 1 h 30 (par personne)", format: "1 h 30", price: 3000, unit: "ONCE" },
      { label: "À quatre — 1 h (par personne)", format: "1 h", price: 2000, unit: "ONCE" },
      { label: "À quatre — 1 h 30 (par personne)", format: "1 h 30", price: 2500, unit: "ONCE" },
    ] },
];

async function main() {
  const [season] = await db.insert(schema.seasons).values({ name: "Saison à valider", status: "DRAFT", notes: "Dates, jours fériés, exclusions et date de référence pour l'âge à renseigner." })
    .onConflictDoNothing().returning();
  const seasonId = season?.id ?? (await db.select().from(schema.seasons).where(eq(schema.seasons.name, "Saison à valider")))[0].id;

  const existingRates = await db.select().from(schema.licenceRates).where(eq(schema.licenceRates.seasonId, seasonId));
  if (existingRates.length === 0) {
    const note = "Grille affichée sur le site (supplément aux écoles). Règle d'âge fédérale, sport concerné et compatibilité tennis/padel à confirmer. Ne s'applique pas automatiquement aux stages.";
    await db.insert(schema.licenceRates).values([
      { seasonId, sport: "tennis", label: "6 ans et moins", minAge: null, maxAge: 6, amountCents: 1300, ageRuleNote: note, validated: false },
      { seasonId, sport: "tennis", label: "7–18 ans", minAge: 7, maxAge: 18, amountCents: 2300, ageRuleNote: note, validated: false },
      { seasonId, sport: "tennis", label: "Plus de 18 ans", minAge: 19, maxAge: null, amountCents: 3300, ageRuleNote: note, validated: false },
    ]);
  }

  let created = 0;
  for (const o of offers) {
    const [exists] = await db.select().from(schema.offers).where(eq(schema.offers.slug, o.slug));
    if (exists) continue;
    const [offer] = await db.insert(schema.offers).values({
      slug: o.slug, title: o.title, sport: o.sport, audience: o.audience, kind: o.kind, status: "DRAFT",
      inInitialScope: o.scope ?? true, seasonId: o.scope === false ? null : seasonId, summary: o.summary ?? null, includes: o.includes ?? null,
      levels: ["Débutant", "Initiation", "Intermédiaire", "Confirmé", "Compétition", "Je ne sais pas"],
      placementMode: o.placement ?? "REQUEST", licenceRequirement: o.kind === "CAMP" && o.placement !== "INTEREST" ? "UNSET" : "UNSET",
      licenceSport: o.licenceSport ?? null, allowInstallments: o.kind !== "CAMP" && (o.installments ?? false),
      minParticipants: o.minParticipants ?? null, memberDiscountNote: o.memberDiscountNote ?? null,
      sourceUrl: o.sourceUrl, sourceNote: o.sourceNote ?? null, sourceCapturedAt: CAPTURED,
    }).returning();
    for (const [i, v] of o.variants.entries()) {
      const [variant] = await db.insert(schema.offerVariants).values({
        offerId: offer.id, label: v.label, format: v.format, unit: v.unit ?? "SEASON", components: v.components ?? [], displayPriceNote: v.note ?? null, sortOrder: i,
      }).returning();
      await db.insert(schema.priceVersions).values({ variantId: variant.id, amountCents: v.price, source: `Prix affiché sur le site public, relevé du ${CAPTURED}`, validFrom: new Date("2026-12-09T00:00:00Z") });
    }
    for (const op of o.options ?? []) {
      await db.insert(schema.offerOptions).values({ offerId: offer.id, code: op.code, label: op.label, unit: op.unit, priceCents: op.price, eligibleForDay: false, dayPriceCents: null, active: false });
    }
    created++;
  }
  console.log(`Catalogue : ${created} offre(s) créée(s) en brouillon (${offers.length} dans le relevé).`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
