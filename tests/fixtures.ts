import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { addDays, parisToUtc, todayParis } from "@/lib/dates";
import type { RegistrationInput } from "@/lib/registration";

let n = 0;
const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}`;

export async function resetData() {
  await db.execute(sql`truncate table
    attendance, consents, payment_allocations, refunds, payments, installments, payment_plans, order_items, orders,
    seat_reservations, group_memberships, registration_components, waitlist_entries, cancellation_requests, licence_records,
    registrations, guardianships, participants, household_memberships, households, auth_sessions, login_tokens, users,
    group_variants, activity_sessions, groups, price_versions, offer_options, payment_plan_options, offer_variants,
    campaigns, interest_requests, offers, licence_rates, seasons, email_messages, jobs, integration_events, audit_logs,
    number_sequences, rate_limit_hits cascade`);
}

export async function makeSeason() {
  const today = todayParis();
  const [s] = await db.insert(schema.seasons).values({
    name: "Test " + uid(), startDate: today, endDate: addDays(today, 200), ageReferenceDate: "2026-12-31", status: "ACTIVE",
  }).returning();
  await db.insert(schema.licenceRates).values([
    { seasonId: s.id, sport: "tennis", label: "6 ans et moins", maxAge: 6, amountCents: 1300, validated: true },
    { seasonId: s.id, sport: "tennis", label: "7–18 ans", minAge: 7, maxAge: 18, amountCents: 2300, validated: true },
    { seasonId: s.id, sport: "tennis", label: "Plus de 18 ans", minAge: 19, amountCents: 3300, validated: true },
  ]);
  return s;
}

async function makeGroup(offerId: string, variantIds: string[], opts: { name: string; capacity: number; dates: string[]; start: string; end: string; sport?: "TENNIS" | "PADEL" | null }) {
  const [g] = await db.insert(schema.groups).values({ offerId, name: opts.name, capacityMax: opts.capacity, startTime: opts.start, endTime: opts.end, sport: opts.sport ?? null }).returning();
  await db.insert(schema.groupVariants).values(variantIds.map((variantId) => ({ groupId: g.id, variantId })));
  await db.insert(schema.activitySessions).values(opts.dates.map((d) => ({ groupId: g.id, date: d, startsAt: parisToUtc(d, opts.start), endsAt: parisToUtc(d, opts.end) })));
  return g;
}

export async function makeSchoolOffer(opts: { capacity?: number; priceCents?: number; licence?: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE"; audience?: "CHILD" | "ADULT"; sport?: "TENNIS" | "PADEL"; minAge?: number; maxAge?: number } = {}) {
  const season = await makeSeason();
  const [offer] = await db.insert(schema.offers).values({
    slug: "ecole-" + uid(), title: "École test", sport: opts.sport ?? "TENNIS", audience: opts.audience ?? "CHILD", kind: "SCHOOL", status: "PUBLISHED",
    seasonId: season.id, minAge: opts.minAge ?? 4, maxAge: opts.maxAge ?? 17, placementMode: "DIRECT",
    licenceRequirement: opts.licence ?? "REQUIRED", licenceSport: "tennis", allowInstallments: true,
    termsText: "Conditions test", cancellationPolicy: "Politique test",
  }).returning();
  const [variant] = await db.insert(schema.offerVariants).values({ offerId: offer.id, label: "1 séance", components: [{ sport: opts.sport ?? "TENNIS", label: "Séance 1 h", minutes: 60 }] }).returning();
  await db.insert(schema.priceVersions).values({ variantId: variant.id, amountCents: opts.priceCents ?? 22000, validFrom: new Date(Date.now() - 86400_000) });
  const today = todayParis();
  const dates = Array.from({ length: 10 }, (_, i) => addDays(today, 7 * (i + 1)));
  const group = await makeGroup(offer.id, [variant.id], { name: "Mercredi 17 h", capacity: opts.capacity ?? 8, dates, start: "17:00", end: "18:00" });
  const [plan] = await db.insert(schema.paymentPlanOptions).values({ offerId: offer.id, label: "3 fois", installmentCount: 3, laterDueDates: [addDays(today, 30), addDays(today, 60)] }).returning();
  return { season, offer, variant, group, plan };
}

export async function makeCampOffer(opts: { capacity?: number } = {}) {
  const season = await makeSeason();
  const [offer] = await db.insert(schema.offers).values({
    slug: "stage-" + uid(), title: "Stage test", sport: "MULTI", audience: "CHILD", kind: "CAMP", status: "PUBLISHED",
    seasonId: season.id, minAge: 4, maxAge: 18, placementMode: "DIRECT", licenceRequirement: "NOT_APPLICABLE",
    allowInstallments: true, // volontairement incohérent : la règle « stage » doit l'emporter
    termsText: "Conditions", cancellationPolicy: "Politique",
  }).returning();
  const [week] = await db.insert(schema.offerVariants).values({ offerId: offer.id, label: "Semaine", unit: "WEEK", components: [{ sport: "MULTI", label: "Stage" }] }).returning();
  const [day] = await db.insert(schema.offerVariants).values({ offerId: offer.id, label: "Journée", unit: "DAY", components: [{ sport: "MULTI", label: "Stage" }] }).returning();
  await db.insert(schema.priceVersions).values([
    { variantId: week.id, amountCents: 16000, validFrom: new Date(Date.now() - 86400_000) },
    { variantId: day.id, amountCents: 5000, validFrom: new Date(Date.now() - 86400_000) },
  ]);
  await db.insert(schema.offerOptions).values({ offerId: offer.id, code: "repas", label: "Repas et goûter", unit: "WEEK", priceCents: 5500, eligibleForDay: false, active: true });
  const start = addDays(todayParis(), 20);
  const dates = Array.from({ length: 5 }, (_, i) => addDays(start, i));
  const group = await makeGroup(offer.id, [week.id, day.id], { name: "Semaine 1", capacity: opts.capacity ?? 2, dates, start: "10:00", end: "17:00" });
  await db.insert(schema.paymentPlanOptions).values({ offerId: offer.id, label: "3 fois (ne doit jamais servir)", installmentCount: 3, laterDueDates: [addDays(todayParis(), 30), addDays(todayParis(), 60)] });
  return { season, offer, week, day, group, dates };
}

export function childInput(o: { offerSlug: string; variantId: string; groupIds: string[] }, child: Partial<{ firstName: string; birthDate: string }> = {}, extra: Partial<RegistrationInput> = {}): RegistrationInput {
  return {
    offerSlug: o.offerSlug, variantId: o.variantId, groupIds: o.groupIds, selectedDates: [],
    participant: { firstName: child.firstName ?? "Léa", lastName: "Martin", birthDate: child.birthDate ?? "2016-05-10", sameAddressAsGuardian: true },
    guardian: { firstName: "Claire", lastName: "Martin", relationship: "Mère", email: "claire.martin@example.invalid", phone: "06 12 34 56 78",
      address: { street: "1 rue des Acacias", postalCode: "06610", city: "La Gaude", country: "France" } },
    declaredLevel: "Débutant",
    licence: { declaration: "NO_LICENCE", wanted: false },
    optionCodes: [],
    consents: { terms: true, privacyNotice: true, guardianAttestation: true, marketing: false, imageRights: false },
    source: { src: "link" },
    ...extra,
  } as unknown as RegistrationInput;
}

export function adultInput(o: { offerSlug: string; variantId: string; groupIds: string[] }): RegistrationInput {
  return {
    offerSlug: o.offerSlug, variantId: o.variantId, groupIds: o.groupIds, selectedDates: [],
    participant: {
      firstName: "Paul", lastName: "Durand", birthDate: "1985-03-02", email: "paul@example.invalid", phone: "0612345679",
      address: { street: "2 avenue du Padel", postalCode: "06000", city: "Nice", country: "France" }, sameAddressAsGuardian: false,
    },
    declaredLevel: "Intermédiaire",
    licence: { declaration: "HAS_LICENCE", number: "1234567A", licenceType: "FFT", wanted: false },
    optionCodes: [],
    consents: { terms: true, privacyNotice: true, guardianAttestation: false, marketing: false, imageRights: false },
    source: {},
  } as unknown as RegistrationInput;
}
