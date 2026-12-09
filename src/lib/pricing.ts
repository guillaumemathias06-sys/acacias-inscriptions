import { and, eq } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db";
import { currentPrice, installmentsAllowed, type Offer, type Variant } from "./catalog";
import { ageAt, birthYear, todayParis } from "./dates";
import { HttpError } from "./errors";
import { splitInstallments } from "./money";

export type LicenceDeclarationInput = "HAS_LICENCE" | "NO_LICENCE" | "UNKNOWN";
export type QuoteItem = { category: "SCHOOL" | "CAMP" | "KIDS_CLUB" | "LICENCE" | "OPTION" | "FEE" | "OTHER"; label: string; unitCents: number; quantity: number; amountCents: number };
export type Quote = {
  items: QuoteItem[];
  totalCents: number;
  paymentMode: "SINGLE" | "INSTALLMENTS";
  schedule: { seq: number; dueDate: string; amountCents: number }[];
  planOptionId: string | null;
  licence: { required: boolean; declaration: LicenceDeclarationInput | null; feeCents: number | null; status: "TO_VERIFY" | "TO_CREATE" | "NOT_APPLICABLE"; pendingValidation: boolean; rateLabel?: string };
  priceVersionId: string;
  ageReferenceDate: string;
};

export async function ageReferenceFor(tx: DbOrTx, offer: Offer) {
  if (offer.ageReferenceDate) return offer.ageReferenceDate;
  if (offer.seasonId) {
    const [s] = await tx.select().from(schema.seasons).where(eq(schema.seasons.id, offer.seasonId));
    if (s?.ageReferenceDate) return s.ageReferenceDate;
  }
  return null;
}

/** Vérifie les critères d'âge configurés pour l'offre. Retourne null si éligible, sinon un message. */
export function eligibilityProblem(offer: Offer, birthDate: string, refDate: string | null): string | null {
  const y = birthYear(birthDate);
  if (offer.minBirthYear !== null && y < offer.minBirthYear) return `Offre réservée aux personnes nées à partir de ${offer.minBirthYear}.`;
  if (offer.maxBirthYear !== null && y > offer.maxBirthYear) return `Offre réservée aux personnes nées jusqu'en ${offer.maxBirthYear}.`;
  if (offer.minAge !== null || offer.maxAge !== null) {
    if (!refDate) return "Date de référence pour l'âge non configurée : inscription impossible pour le moment.";
    const age = ageAt(birthDate, refDate);
    if (offer.minAge !== null && age < offer.minAge) return `Âge minimum : ${offer.minAge} ans (au ${refDate}).`;
    if (offer.maxAge !== null && age > offer.maxAge) return `Âge maximum : ${offer.maxAge} ans (au ${refDate}).`;
  }
  return null;
}

export function isMinor(birthDate: string, today = todayParis()) {
  return ageAt(birthDate, today) < 18;
}

const ACTIVITY_CATEGORY = { SCHOOL: "SCHOOL", CAMP: "CAMP", KIDS_CLUB: "KIDS_CLUB", OTHER: "OTHER" } as const;

/** Calcul serveur, en centimes. Aucune donnée tarifaire venant du navigateur n'est utilisée. */
export async function computeQuote(
  tx: DbOrTx,
  input: {
    offer: Offer;
    variant: Variant;
    birthDate: string;
    dayCount?: number; // variante à la journée : nombre de dates choisies
    optionCodes: string[];
    licenceDeclaration: LicenceDeclarationInput | null;
    licenceWanted?: boolean; // licence facultative
    paymentMode: "SINGLE" | "INSTALLMENTS";
    planOptionId?: string | null;
    today?: string;
  },
): Promise<Quote> {
  const { offer, variant } = input;
  const today = input.today ?? todayParis();
  if (variant.offerId !== offer.id) throw new HttpError(400, "Variante incohérente");
  const price = await currentPrice(tx, variant.id);
  if (!price || price.amountCents === null) throw new HttpError(409, "Tarif à renseigner par le club : paiement indisponible.", "PRICE_MISSING");
  const refDate = await ageReferenceFor(tx, offer);
  if (!refDate) throw new HttpError(409, "Date de référence pour l'âge non configurée.", "AGE_REF_MISSING");
  const problem = eligibilityProblem(offer, input.birthDate, refDate);
  if (problem) throw new HttpError(422, problem, "NOT_ELIGIBLE");

  const items: QuoteItem[] = [];
  const isDay = variant.unit === "DAY";
  const qty = isDay ? input.dayCount ?? 0 : 1;
  if (isDay && qty < 1) throw new HttpError(422, "Choisissez au moins une date.");
  items.push({ category: ACTIVITY_CATEGORY[offer.kind], label: `${offer.title} — ${variant.label}`, unitCents: price.amountCents, quantity: qty, amountCents: price.amountCents * qty });

  // Options : prix hebdomadaire ou tarif journalier explicitement renseigné (jamais de prorata).
  if (input.optionCodes.length) {
    const opts = await tx.select().from(schema.offerOptions).where(and(eq(schema.offerOptions.offerId, offer.id), eq(schema.offerOptions.active, true)));
    for (const code of new Set(input.optionCodes)) {
      const o = opts.find((x) => x.code === code && (x.variantIds.length === 0 || x.variantIds.includes(variant.id)));
      if (!o) throw new HttpError(422, `Option indisponible pour cette formule : ${code}`);
      if (isDay) {
        if (!o.eligibleForDay || o.dayPriceCents === null) throw new HttpError(422, `L'option « ${o.label} » n'est pas proposée à la journée.`);
        items.push({ category: "OPTION", label: o.label + " (par jour)", unitCents: o.dayPriceCents, quantity: qty, amountCents: o.dayPriceCents * qty });
      } else {
        if (o.priceCents === null) throw new HttpError(422, `Tarif de l'option « ${o.label} » à renseigner.`);
        items.push({ category: "OPTION", label: o.label, unitCents: o.priceCents, quantity: 1, amountCents: o.priceCents });
      }
    }
  }

  // Licence
  let licence: Quote["licence"] = { required: false, declaration: null, feeCents: 0, status: "NOT_APPLICABLE", pendingValidation: false };
  if (offer.licenceRequirement === "UNSET") throw new HttpError(409, "Règle de licence non configurée.");
  if (offer.licenceRequirement !== "NOT_APPLICABLE") {
    const decl = input.licenceDeclaration;
    if (!decl) throw new HttpError(422, "Indiquez la situation de licence.");
    const required = offer.licenceRequirement === "REQUIRED";
    if (decl === "HAS_LICENCE") licence = { required, declaration: decl, feeCents: 0, status: "TO_VERIFY", pendingValidation: false };
    else if (decl === "UNKNOWN") licence = { required, declaration: decl, feeCents: null, status: "TO_VERIFY", pendingValidation: true };
    else if (required || input.licenceWanted) {
      const rate = await licenceRateFor(tx, offer, input.birthDate, refDate);
      items.push({ category: "LICENCE", label: `Licence ${offer.licenceSport ?? ""} — ${rate.label}`.replace("  ", " "), unitCents: rate.amountCents!, quantity: 1, amountCents: rate.amountCents! });
      licence = { required, declaration: decl, feeCents: rate.amountCents, status: "TO_CREATE", pendingValidation: false, rateLabel: rate.label };
    } else licence = { required, declaration: decl, feeCents: 0, status: "NOT_APPLICABLE", pendingValidation: false };
  }

  // Mode de paiement
  let schedule: Quote["schedule"] = [];
  let planOptionId: string | null = null;
  if (input.paymentMode === "INSTALLMENTS") {
    if (!installmentsAllowed(offer)) throw new HttpError(422, "Cette offre doit être réglée en une seule fois.", "INSTALLMENTS_FORBIDDEN");
    if (!input.planOptionId) throw new HttpError(422, "Choisissez un échéancier.");
    const [plan] = await tx.select().from(schema.paymentPlanOptions)
      .where(and(eq(schema.paymentPlanOptions.id, input.planOptionId), eq(schema.paymentPlanOptions.offerId, offer.id), eq(schema.paymentPlanOptions.active, true)));
    if (!plan || plan.installmentCount < 2) throw new HttpError(422, "Échéancier indisponible.");
    if (plan.laterDueDates.length !== plan.installmentCount - 1) throw new HttpError(409, "Échéancier incomplet.");
    if (plan.laterDueDates.some((d) => d <= today)) throw new HttpError(409, "Échéancier dépassé : contactez le club.");
    if (plan.feeCents > 0) items.push({ category: "FEE", label: `Frais de paiement en ${plan.installmentCount} fois`, unitCents: plan.feeCents, quantity: 1, amountCents: plan.feeCents });
    planOptionId = plan.id;
    const total = items.reduce((s, i) => s + i.amountCents, 0);
    const parts = splitInstallments(total, plan.installmentCount);
    const dates = [today, ...[...plan.laterDueDates].sort()];
    schedule = parts.map((amountCents, i) => ({ seq: i + 1, dueDate: dates[i], amountCents }));
  }
  const totalCents = items.reduce((s, i) => s + i.amountCents, 0);
  if (input.paymentMode === "SINGLE") schedule = [{ seq: 1, dueDate: today, amountCents: totalCents }];
  return { items, totalCents, paymentMode: input.paymentMode, schedule, planOptionId, licence, priceVersionId: price.id, ageReferenceDate: refDate };
}

async function licenceRateFor(tx: DbOrTx, offer: Offer, birthDate: string, refDate: string) {
  if (!offer.seasonId || !offer.licenceSport) throw new HttpError(409, "Licence : saison ou sport non configuré.");
  const age = ageAt(birthDate, refDate);
  const rates = await tx.select().from(schema.licenceRates)
    .where(and(eq(schema.licenceRates.seasonId, offer.seasonId), eq(schema.licenceRates.sport, offer.licenceSport), eq(schema.licenceRates.validated, true)));
  const r = rates.find((x) => x.amountCents !== null && (x.minAge === null || age >= x.minAge) && (x.maxAge === null || age <= x.maxAge));
  if (!r) throw new HttpError(409, "Tarif de licence non validé pour cet âge : le club doit compléter la grille.", "LICENCE_RATE_MISSING");
  return r;
}
