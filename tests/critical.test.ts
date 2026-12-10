import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { createRegistration, startCheckout, joinWaitlist, cancelRegistration, assignPlacement, registrationFromPaymentToken } from "@/lib/registration";
import { completeSimulatedCheckout } from "@/lib/payments/simulate";
import { applyPaymentSucceeded, chargeDueInstallments, createRefund, recomputeFinancialStatus } from "@/lib/payments/ledger";
import { changePrice, deleteDraftOffer, setOfferStatus } from "@/lib/admin-offers";
import { createSession, getSessionByToken, consumeResetToken, createLoginToken, authenticate, hashPassword, verifyPassword } from "@/lib/auth-core";
import { registrationForViewer, paymentForViewer } from "@/lib/access";
import { expireHolds } from "@/lib/capacity";
import { headline, receivables, byCategory } from "@/lib/metrics";
import { splitInstallments } from "@/lib/money";
import { toCsv } from "@/lib/csv";
import { generateTotpSecret, totpCode, verifyTotp } from "@/lib/crypto";
import { addDays, todayParis } from "@/lib/dates";
import { publicationIssues } from "@/lib/catalog";
import { resetData, makeSchoolOffer, makeCampOffer, childInput, adultInput } from "./fixtures";

const guest = { householdIds: [] as string[] };

async function pay(registrationId: string, mode: "SINGLE" | "INSTALLMENTS" = "SINGLE", planOptionId?: string, pm: "sim_pm_ok" | "sim_pm_decline" = "sim_pm_ok") {
  const co = await startCheckout({ registrationId, paymentMode: mode, planOptionId, mandateAccepted: mode === "INSTALLMENTS" });
  if (co.full) throw new Error("complet");
  await completeSimulatedCheckout({ orderId: co.orderId, paymentMethod: pm, eventId: "evt_" + co.orderId });
  return co.orderId;
}
const reg = async (id: string) => (await db.select().from(schema.registrations).where(eq(schema.registrations.id, id)))[0];

beforeEach(resetData);

describe("Règles unitaires", () => {
  it("échéancier : somme exacte, arrondi sur la dernière échéance", () => {
    expect(splitInstallments(100000, 3)).toEqual([33333, 33333, 33334]);
    for (const [t, n] of [[84000, 10], [1, 3], [65000, 10], [99999, 7]]) expect(splitInstallments(t, n).reduce((a, b) => a + b, 0)).toBe(t);
  });
  it("CSV : protection contre l'injection de formules", () => {
    const out = toCsv(["a"], [["=HYPERLINK(\"x\")"], ["+33 6"], ["-1"], ["@cmd"], ["normal"]]);
    expect(out).toContain("'=HYPERLINK");
    expect(out).toContain("'+33 6");
    expect(out).toContain("'@cmd");
    expect(out.startsWith("﻿")).toBe(true);
  });
  it("TOTP : code courant accepté, code faux refusé", () => {
    const s = generateTotpSecret();
    expect(verifyTotp(s, totpCode(s))).toBe(true);
    expect(verifyTotp(s, "000000") && totpCode(s) !== "000000").toBe(false);
  });
});

describe("Parcours critiques (brief §10)", () => {
  it("1. un parent inscrit deux enfants dans le même groupe sans mélange de dossiers", async () => {
    const f = await makeSchoolOffer();
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "Léa", birthDate: "2016-05-10" }), guest);
    // 2e enfant : même foyer (session invitée limitée au foyer créé), sans ressaisir le responsable
    const b = await createRegistration(childInput(base, { firstName: "Tom", birthDate: "2018-09-01" }), { householdIds: [a.householdId] });
    expect(b.householdId).toBe(a.householdId);
    const ra = await reg(a.registrationId), rb = await reg(b.registrationId);
    expect(ra.participantId).not.toBe(rb.participantId);
    await pay(a.registrationId); await pay(b.registrationId);
    const lic = await db.select().from(schema.licenceRecords);
    expect(new Set(lic.map((l) => l.participantId)).size).toBe(2);
    expect((await reg(a.registrationId)).status).toBe("CONFIRMED");
    expect((await reg(b.registrationId)).status).toBe("CONFIRMED");
    // Homonyme : même nom/prénom mais autre date de naissance = autre participant
    const c = await createRegistration(childInput(base, { firstName: "Léa", birthDate: "2015-01-01" }), { householdIds: [a.householdId] });
    expect((await reg(c.registrationId)).participantId).not.toBe(ra.participantId);
    // Doublon participant/offre/période refusé
    await expect(createRegistration(childInput(base, { firstName: "Léa", birthDate: "2016-05-10" }), { householdIds: [a.householdId] })).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("2. un adulte s'inscrit au padel sans responsable légal", async () => {
    const f = await makeSchoolOffer({ audience: "ADULT", sport: "PADEL", minAge: 18, maxAge: 99 });
    const r = await createRegistration(adultInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    expect(await db.select().from(schema.guardianships)).toHaveLength(0);
    const consents = await db.select().from(schema.consents).where(eq(schema.consents.registrationId, r.registrationId));
    expect(consents.find((c) => c.kind === "guardian_attestation")).toBeUndefined();
    expect(consents.find((c) => c.kind === "marketing")?.granted).toBe(false);
    // Un mineur sans responsable légal est refusé
    const f2 = await makeSchoolOffer();
    const bad = childInput({ offerSlug: f2.offer.slug, variantId: f2.variant.id, groupIds: [f2.group.id] });
    delete (bad as { guardian?: unknown }).guardian;
    await expect(createRegistration(bad, guest)).rejects.toThrow(/responsable légal/);
  });

  it("3. licence existante, absente ou incertaine : bon parcours et bon prix", async () => {
    const f = await makeSchoolOffer({ priceCents: 22000 });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const none = await createRegistration(childInput(base, { firstName: "A" }), guest); // 10 ans → 23 €
    const has = await createRegistration(childInput(base, { firstName: "B" }, { licence: { declaration: "HAS_LICENCE", number: "999", licenceType: undefined, wanted: false } }), guest);
    const unk = await createRegistration(childInput(base, { firstName: "C" }, { licence: { declaration: "UNKNOWN", number: undefined, licenceType: undefined, wanted: false } }), guest);
    expect((await reg(none.registrationId)).totalCents).toBe(22000 + 2300);
    expect((await reg(has.registrationId)).totalCents).toBe(22000);
    expect((await reg(unk.registrationId)).totalCents).toBe(22000);
    const recs = await db.select().from(schema.licenceRecords);
    const by = (id: string) => recs.find((r) => r.registrationId === id)!;
    expect(by(none.registrationId)).toMatchObject({ status: "TO_CREATE", feeCents: 2300 });
    expect(by(has.registrationId)).toMatchObject({ status: "TO_VERIFY", feeCents: 0, number: "999" });
    expect(by(unk.registrationId)).toMatchObject({ status: "TO_VERIFY", feeCents: null, declaration: "UNKNOWN" });
    await expect(createRegistration(childInput(base, { firstName: "D" }, { licence: { declaration: "HAS_LICENCE", number: undefined, licenceType: undefined, wanted: false } }), guest)).rejects.toThrow(/Numéro/);
  });

  it("4. école réglée selon un échéancier exact, avec gestion d'un refus futur", async () => {
    const f = await makeSchoolOffer({ priceCents: 100000, licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    await pay(r.registrationId, "INSTALLMENTS", f.plan.id, "sim_pm_decline");
    const after = await reg(r.registrationId);
    expect(after.status).toBe("CONFIRMED"); // confirmée après la 1re échéance
    expect(after.financialStatus).toBe("PARTIALLY_PAID");
    const insts = await db.select().from(schema.installments).orderBy(schema.installments.seq);
    expect(insts.map((i) => i.amountCents)).toEqual([33333, 33333, 33334]);
    expect(insts.reduce((s, i) => s + i.amountCents, 0)).toBe(100000);
    expect(insts[0].status).toBe("PAID");
    // 2e échéance arrive à terme : refus → impayé, notification, lien de régularisation, place conservée
    const res = await chargeDueInstallments(addDays(todayParis(), 31));
    expect(res).toEqual([{ id: insts[1].id, status: "failed" }]);
    const [i2] = await db.select().from(schema.installments).where(eq(schema.installments.id, insts[1].id));
    expect(i2.status).toBe("FAILED");
    expect(i2.regularizationTokenHash).toBeTruthy();
    const r2 = await reg(r.registrationId);
    expect(r2.status).toBe("CONFIRMED");
    expect(r2.financialStatus).toBe("OVERDUE");
    expect((await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.template, "payment_failed")))).toHaveLength(1);
    // Relance du traitement : pas de double prélèvement
    expect(await chargeDueInstallments(addDays(todayParis(), 31))).toEqual([]);
  });

  it("5. un stage ne peut pas être fractionné, même en forçant la requête", async () => {
    const f = await makeCampOffer();
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }), guest);
    const [plan] = await db.select().from(schema.paymentPlanOptions).where(eq(schema.paymentPlanOptions.offerId, f.offer.id));
    await expect(startCheckout({ registrationId: r.registrationId, paymentMode: "INSTALLMENTS", planOptionId: plan.id, mandateAccepted: true }))
      .rejects.toMatchObject({ code: "INSTALLMENTS_FORBIDDEN" });
    expect(await db.select().from(schema.orders)).toHaveLength(0);
    // Paiement unique couvrant la totalité (activité + option)
    await db.update(schema.registrations).set({ optionCodes: ["repas"] }).where(eq(schema.registrations.id, r.registrationId));
    const orderId = await pay(r.registrationId);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
    expect(o).toMatchObject({ paymentMode: "SINGLE", totalCents: 16000 + 5500 });
    expect(await db.select().from(schema.paymentPlans)).toHaveLength(0);
  });

  it("6. deux personnes tentent la dernière place simultanément : une seule l'obtient", async () => {
    const f = await makeSchoolOffer({ capacity: 1, licence: "NOT_APPLICABLE" });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "A" }), guest);
    const b = await createRegistration(childInput(base, { firstName: "B" }), guest);
    const results = await Promise.all([
      startCheckout({ registrationId: a.registrationId, paymentMode: "SINGLE" }),
      startCheckout({ registrationId: b.registrationId, paymentMode: "SINGLE" }),
    ]);
    expect(results.filter((x) => !x.full)).toHaveLength(1);
    expect(results.filter((x) => x.full)).toHaveLength(1);
    const [{ max }] = (await db.execute<{ max: number }>(sql`select max(n)::int as max from (select count(*) n from seat_reservations where status <> 'RELEASED' group by session_id) t`)).rows;
    expect(max).toBe(1);
    // Le perdant rejoint la liste d'attente : aucun paiement
    const loser = results[0].full ? a : b;
    await joinWaitlist(loser.registrationId);
    expect((await reg(loser.registrationId)).status).toBe("WAITLIST");
  });

  it("7. une semaine de stage et une journée isolée partagent la capacité", async () => {
    const f = await makeCampOffer({ capacity: 2 });
    const w1 = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }, { firstName: "W1" }), guest);
    await pay(w1.registrationId);
    const d1 = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.day.id, groupIds: [f.group.id] }, { firstName: "D1" }, { selectedDates: [f.dates[2]] }), guest);
    expect((await reg(d1.registrationId)).totalCents).toBe(5000);
    await pay(d1.registrationId);
    // Le mercredi (dates[2]) est plein : une 2e semaine est refusée, une journée un autre jour passe
    const w2 = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }, { firstName: "W2" }), guest);
    expect((await startCheckout({ registrationId: w2.registrationId, paymentMode: "SINGLE" })).full).toBe(true);
    const d2 = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.day.id, groupIds: [f.group.id] }, { firstName: "D2" }, { selectedDates: [f.dates[0]] }), guest);
    expect((await startCheckout({ registrationId: d2.registrationId, paymentMode: "SINGLE" })).full).toBe(false);
    // Option repas hebdomadaire non proposée à la journée sans tarif journalier
    await expect(createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.day.id, groupIds: [f.group.id] }, { firstName: "D3" }, { selectedDates: [f.dates[1]], optionCodes: ["repas"] }), guest))
      .rejects.toThrow(/journée/);
  });

  it("8. webhook dupliqué : ni double inscription ni double recette", async () => {
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    const co = await startCheckout({ registrationId: r.registrationId, paymentMode: "SINGLE" });
    if (co.full) throw new Error();
    await completeSimulatedCheckout({ orderId: co.orderId, paymentMethod: "sim_pm_ok", eventId: "evt_1" });
    await completeSimulatedCheckout({ orderId: co.orderId, paymentMethod: "sim_pm_ok", eventId: "evt_1" }); // même événement
    await completeSimulatedCheckout({ orderId: co.orderId, paymentMethod: "sim_pm_ok", eventId: "evt_2" }); // autre événement, même paiement
    const ev = { provider: "stripe" as const, providerRef: "pi_123", orderId: co.orderId, amountCents: 22000, method: "CARD" as const };
    await Promise.all([applyPaymentSucceeded(ev), applyPaymentSucceeded(ev)]); // livraisons concurrentes
    const pays = await db.select().from(schema.payments);
    expect(pays.filter((p) => p.providerRef === "pi_123")).toHaveLength(1);
    expect((await db.select().from(schema.registrations))).toHaveLength(1);
    const seats = await db.select().from(schema.seatReservations).where(eq(schema.seatReservations.status, "CONFIRMED"));
    expect(seats).toHaveLength(10);
    expect((await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.template, "registration_confirmed")))).toHaveLength(1);
  });

  it("9. un changement de tarif préserve le prix contracté", async () => {
    const f = await makeSchoolOffer({ priceCents: 22000, licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    await pay(r.registrationId, "INSTALLMENTS", f.plan.id);
    await changePrice(f.variant.id, 30000, null as never);
    await chargeDueInstallments(addDays(todayParis(), 31));
    const insts = await db.select().from(schema.installments).orderBy(schema.installments.seq);
    expect(insts.reduce((s, i) => s + i.amountCents, 0)).toBe(22000);
    expect((await reg(r.registrationId)).totalCents).toBe(22000);
    const r2 = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }, { firstName: "Nouveau" }), guest);
    expect((await reg(r2.registrationId)).totalCents).toBe(30000);
  });

  it("10. une offre avec inscriptions s'archive sans perte d'historique, sans suppression", async () => {
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    await pay(r.registrationId);
    await setOfferStatus(f.offer.id, "DRAFT", null as never);
    await expect(deleteDraftOffer(f.offer.id, null as never)).rejects.toThrow(/archivez/);
    await setOfferStatus(f.offer.id, "ARCHIVED", null as never, "Fin de saison");
    expect(await db.select().from(schema.payments)).toHaveLength(1);
    expect((await reg(r.registrationId)).status).toBe("CONFIRMED");
    await expect(createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }, { firstName: "X" }), guest)).rejects.toMatchObject({ code: "OFFER_CLOSED" });
  });

  it("11. une famille ne peut jamais consulter le dossier d'une autre", async () => {
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "A" }), guest);
    const bIn = childInput(base, { firstName: "B" });
    bIn.guardian!.email = "autre.famille@example.invalid";
    const b = await createRegistration(bIn, guest);
    await pay(b.registrationId);
    const [ua] = await db.select().from(schema.users).where(eq(schema.users.email, "claire.martin@example.invalid"));
    // Session invitée limitée au foyer A
    const { token } = await createSession(ua.id, { scopeHouseholdId: a.householdId });
    const ctx = await getSessionByToken(token);
    expect(await registrationForViewer(ctx, a.registrationId)).not.toBeNull();
    expect(await registrationForViewer(ctx, b.registrationId)).toBeNull();
    const [pb] = await db.select().from(schema.payments);
    expect(await paymentForViewer(ctx, pb.id)).toBeNull();
    // Usurpation : quelqu'un s'inscrit avec l'email de la famille B → nouveau foyer, aucun accès à B
    const spoof = childInput(base, { firstName: "Intrus" });
    spoof.guardian!.email = "autre.famille@example.invalid";
    const s = await createRegistration(spoof, guest);
    expect(s.householdId).not.toBe(b.householdId);
    const [ub] = await db.select().from(schema.users).where(eq(schema.users.email, "autre.famille@example.invalid"));
    const tok = await createSession(ub.id, { scopeHouseholdId: s.householdId });
    expect(await registrationForViewer(await getSessionByToken(tok.token), b.registrationId)).toBeNull();
    // Session complète : uniquement les foyers vérifiés ; avant vérification de l'adresse, rien
    const full = await createSession(ub.id);
    expect(await registrationForViewer(await getSessionByToken(full.token), b.registrationId)).toBeNull();
    const login = await createLoginToken("autre.famille@example.invalid");
    await consumeResetToken(login, "NouveauMdp2026");
    const after = await createSession(ub.id); // le changement de mot de passe ferme les anciennes sessions
    expect(await registrationForViewer(await getSessionByToken(after.token), b.registrationId)).not.toBeNull();
    expect(await consumeResetToken(login, "NouveauMdp2026")).toBeNull(); // lien à usage unique
    expect(await registrationForViewer(await getSessionByToken(full.token), "not-a-uuid")).toBeNull();
  });

  it("12. publication bloquée si données incomplètes ; offre fermée refusée", async () => {
    const f = await makeSchoolOffer();
    expect(await db.transaction((tx) => publicationIssues(tx, f.offer.id))).toEqual([]);
    await changePrice(f.variant.id, null, null as never);
    const issues = await db.transaction((tx) => publicationIssues(tx, f.offer.id));
    expect(issues.join(" ")).toMatch(/Prix à renseigner/);
    await setOfferStatus(f.offer.id, "UNPUBLISHED", null as never);
    await expect(createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest)).rejects.toMatchObject({ code: "OFFER_CLOSED" });
  });

  it("13. réservation expirée puis reprise ; paiement tardif sans place = exception, pas de surinscription", async () => {
    const f = await makeSchoolOffer({ capacity: 1, licence: "NOT_APPLICABLE" });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "A" }), guest);
    const coA = await startCheckout({ registrationId: a.registrationId, paymentMode: "SINGLE" });
    if (coA.full) throw new Error();
    await db.update(schema.seatReservations).set({ expiresAt: new Date(Date.now() - 1000) });
    await db.transaction((tx) => expireHolds(tx));
    // B prend la place libérée et paie
    const b = await createRegistration(childInput(base, { firstName: "B" }), guest);
    await pay(b.registrationId);
    // A paie en retard : enregistré, mais pas de surinscription
    await completeSimulatedCheckout({ orderId: coA.orderId, paymentMethod: "sim_pm_ok", eventId: "late" });
    const ra = await reg(a.registrationId);
    expect(ra.status).toBe("PENDING_VALIDATION");
    expect(ra.exceptionNote).toMatch(/aucune place/);
    const [{ max }] = (await db.execute<{ max: number }>(sql`select max(n)::int as max from (select count(*) n from seat_reservations where status = 'CONFIRMED' group by session_id) t`)).rows;
    expect(max).toBe(1);
    // Reprise : un parcours interrompu peut redémarrer (nouvelle commande, l'ancienne est annulée)
    const f2 = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const c = await createRegistration(childInput({ offerSlug: f2.offer.slug, variantId: f2.variant.id, groupIds: [f2.group.id] }), guest);
    const c1 = await startCheckout({ registrationId: c.registrationId, paymentMode: "SINGLE" });
    const c2 = await startCheckout({ registrationId: c.registrationId, paymentMode: "SINGLE" });
    if (c1.full || c2.full) throw new Error();
    const orders = await db.select().from(schema.orders).where(eq(schema.orders.registrationId, c.registrationId));
    expect(orders.find((o) => o.id === c1.orderId)?.status).toBe("cancelled");
    expect(orders.find((o) => o.id === c2.orderId)?.status).toBe("open");
  });

  it("14. remboursement et paiement partiel reflétés dans les indicateurs", async () => {
    const f = await makeSchoolOffer({ priceCents: 90000, licence: "NOT_APPLICABLE" });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "A" }), guest);
    await pay(a.registrationId, "INSTALLMENTS", f.plan.id); // 30 000 encaissés sur 90 000
    const b = await createRegistration(childInput(base, { firstName: "B" }), guest);
    await pay(b.registrationId); // 90 000
    const [pb] = await db.select().from(schema.payments).where(eq(schema.payments.amountCents, 90000));
    await createRefund({ paymentId: pb.id, amountCents: 20000, reason: "Geste commercial", actorId: null as never, idempotencyKey: "rf-1" });
    await createRefund({ paymentId: pb.id, amountCents: 20000, reason: "Geste commercial", actorId: null as never, idempotencyKey: "rf-1" }); // rejoué
    await expect(createRefund({ paymentId: pb.id, amountCents: 80000, reason: "Trop", actorId: null as never, idempotencyKey: "rf-2" })).rejects.toThrow(/dépasse/);
    expect((await reg(b.registrationId)).financialStatus).toBe("PARTIALLY_REFUNDED");
    expect((await reg(a.registrationId)).financialStatus).toBe("PARTIALLY_PAID");
    const today = todayParis();
    const h = await headline({ from: today, to: today });
    expect(h).toMatchObject({ registrations: 2, participants: 2, households: 2, ordered: 180000, collected: 120000, refunded: 20000 });
    const rcv = await receivables();
    expect(rcv.future).toBe(60000);
    expect(rcv.dueToDate).toBe(0);
    expect(rcv.outstanding).toBe(60000 + 20000);
    const cats = await byCategory({ from: today, to: today });
    expect(cats.find((c) => c.category === "SCHOOL")?.amount).toBe(180000);
  });
});

describe("Placement, liste d'attente, annulation", () => {
  it("demande de placement : pas de débit avant groupe, puis lien de paiement", async () => {
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    await db.update(schema.offers).set({ placementMode: "REQUEST" }).where(eq(schema.offers.id, f.offer.id));
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [] }, {}, { availability: "Mercredi après 16 h" }), guest);
    expect((await reg(r.registrationId)).status).toBe("TO_PLACE");
    await expect(startCheckout({ registrationId: r.registrationId, paymentMode: "SINGLE" })).rejects.toMatchObject({ code: "NOT_PAYABLE" });
    const url = await assignPlacement(r.registrationId, [f.group.id], null as never);
    const token = url.split("/").pop()!;
    expect((await registrationFromPaymentToken(token))?.id).toBe(r.registrationId);
    await pay(r.registrationId);
    expect((await reg(r.registrationId)).status).toBe("CONFIRMED");
  });

  it("annulation : place libérée et proposée à la liste d'attente, sans remboursement automatique", async () => {
    const f = await makeSchoolOffer({ capacity: 1, licence: "NOT_APPLICABLE" });
    const base = { offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] };
    const a = await createRegistration(childInput(base, { firstName: "A" }), guest);
    await pay(a.registrationId);
    const b = await createRegistration(childInput(base, { firstName: "B" }), guest);
    expect((await startCheckout({ registrationId: b.registrationId, paymentMode: "SINGLE" })).full).toBe(true);
    await joinWaitlist(b.registrationId);
    await cancelRegistration(a.registrationId, "Demande de la famille", null);
    expect((await reg(b.registrationId)).status).toBe("PENDING_PAYMENT");
    const [w] = await db.select().from(schema.waitlistEntries);
    expect(w.status).toBe("OFFERED");
    expect(await db.select().from(schema.refunds)).toHaveLength(0);
    expect((await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.template, "spot_available")))).toHaveLength(1);
    await pay(b.registrationId);
    expect((await reg(b.registrationId)).status).toBe("CONFIRMED");
  });

  it("encaissement manuel (chèque) : enregistré avec auteur et justificatif", async () => {
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    const co = await startCheckout({ registrationId: r.registrationId, paymentMode: "SINGLE" });
    if (co.full) throw new Error();
    await applyPaymentSucceeded({ provider: "manual", providerRef: null, orderId: co.orderId, amountCents: 10000, method: "CHEQUE", proofNote: "Chèque n° 123", recordedById: null });
    const [p] = await db.select().from(schema.payments);
    expect(p).toMatchObject({ method: "CHEQUE", provider: "manual", proofNote: "Chèque n° 123" });
    const st = await db.transaction((tx) => recomputeFinancialStatus(tx, r.registrationId));
    expect(st.status).toBe("PARTIALLY_PAID");
    expect(st.due).toBe(12000);
  });
});

describe("Publication", () => {
  it("une école en demande de placement est publiable sans groupe ; en inscription directe, non", async () => {
    const f = await makeSchoolOffer();
    await db.update(schema.offers).set({ placementMode: "REQUEST" }).where(eq(schema.offers.id, f.offer.id));
    await db.delete(schema.groupVariants); await db.delete(schema.activitySessions); await db.delete(schema.groups);
    expect(await db.transaction((tx) => publicationIssues(tx, f.offer.id))).toEqual([]);
    await db.update(schema.offers).set({ placementMode: "DIRECT" }).where(eq(schema.offers.id, f.offer.id));
    expect((await db.transaction((tx) => publicationIssues(tx, f.offer.id))).join(" ")).toMatch(/Aucun groupe/);
  });
});

describe("Règlement au club (paiement en ligne non activé)", () => {
  it("réserve la place, puis l'encaissement manuel confirme ; option limitée à une formule", async () => {
    const { reserveForOfflinePayment } = await import("@/lib/registration");
    const f = await makeCampOffer({ capacity: 1 });
    await db.update(schema.offerOptions).set({ variantIds: [f.day.id], eligibleForDay: true, dayPriceCents: 1100 });
    await expect(createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }, {}, { optionCodes: ["repas"] }), guest)).rejects.toThrow(/Option indisponible/);
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }), guest);
    const res = await reserveForOfflinePayment(r.registrationId);
    expect(res.full).toBe(false);
    expect((await reg(r.registrationId)).status).toBe("PENDING_PAYMENT");
    const other = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.week.id, groupIds: [f.group.id] }, { firstName: "Autre" }), guest);
    expect((await reserveForOfflinePayment(other.registrationId)).full).toBe(true);
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.registrationId, r.registrationId));
    expect(o).toMatchObject({ provider: "manual", status: "open", totalCents: 16000 });
    await applyPaymentSucceeded({ provider: "manual", providerRef: null, orderId: o.id, amountCents: 16000, method: "CHEQUE", proofNote: "Chèque 42" });
    expect((await reg(r.registrationId))).toMatchObject({ status: "CONFIRMED", financialStatus: "PAID" });
  });
});


describe("Comptes et inscriptions familiales", () => {
  const family = (slug: string, variantId: string, groupId: string, kids: { firstName: string; birthDate: string }[], password?: string) => ({
    offerSlug: slug, account: password ? { password } : undefined,
    guardian: { firstName: "Claire", lastName: "Martin", relationship: "Mère", email: "claire@example.invalid", phone: "0612345678", address: { street: "1 rue A", postalCode: "06610", city: "La Gaude", country: "France" } },
    participants: kids.map((k) => ({ variantId, groupIds: [groupId], selectedDates: [], participant: { firstName: k.firstName, lastName: "Martin", birthDate: k.birthDate, sameAddressAsGuardian: true, emergencyContactName: "Marc", emergencyContactPhone: "0698765432" },
      declaredLevel: "Débutant", licence: { declaration: "NO_LICENCE" as const, wanted: false }, optionCodes: [] })),
    consents: { terms: true as const, privacyNotice: true as const, guardianAttestation: true, marketing: false, imageRights: false }, source: {},
  });

  it("mot de passe : hachage et vérification", () => {
    const h = hashPassword("Tennis2026");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("Tennis2026", h)).toBe(true);
    expect(verifyPassword("tennis2026", h)).toBe(false);
    expect(verifyPassword("x", null)).toBe(false);
  });

  it("première inscription : 2 enfants en un envoi, compte créé, puis email déjà pris refusé", async () => {
    const { createFamilyRegistrations, familyRegistrationInput } = await import("@/lib/registration");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const input = familyRegistrationInput.parse(family(f.offer.slug, f.variant.id, f.group.id, [{ firstName: "Léa", birthDate: "2016-05-10" }, { firstName: "Tom", birthDate: "2018-09-01" }], "Acacias2026"));
    const r = await createFamilyRegistrations(input, { householdIds: [] });
    expect(r.registrations).toHaveLength(2);
    expect(r.createdUserId).toBeTruthy();
    const ps = await db.select().from(schema.participants);
    expect(ps.map((p) => p.firstName).sort()).toEqual(["Léa", "Tom"]);
    expect(new Set(ps.map((p) => p.householdId)).size).toBe(1);
    const user = await authenticate("Claire@Example.invalid", "Acacias2026");
    expect(user?.id).toBe(r.createdUserId);
    expect(await authenticate("claire@example.invalid", "mauvais1")).toBeNull();
    // Le compte voit ses deux dossiers
    const { token } = await createSession(user!.id);
    for (const reg of r.registrations) expect(await registrationForViewer(await getSessionByToken(token), reg.registrationId)).not.toBeNull();
    // Même email sans connexion : refusé, rien n'est créé
    const again = familyRegistrationInput.parse(family(f.offer.slug, f.variant.id, f.group.id, [{ firstName: "Zoé", birthDate: "2017-01-01" }], "AutreMdp99"));
    await expect(createFamilyRegistrations(again, { householdIds: [] })).rejects.toMatchObject({ code: "ACCOUNT_EXISTS" });
    expect(await db.select().from(schema.registrations)).toHaveLength(2);
    // Connecté : 3e enfant ajouté au même foyer sans mot de passe
    const third = familyRegistrationInput.parse(family(f.offer.slug, f.variant.id, f.group.id, [{ firstName: "Zoé", birthDate: "2017-01-01" }]));
    const r3 = await createFamilyRegistrations(third, { householdIds: [r.householdId], userId: user!.id });
    expect(r3.householdId).toBe(r.householdId);
  });

  it("envoi groupé : tout ou rien si un enfant est inéligible ; mot de passe faible refusé", async () => {
    const { createFamilyRegistrations, familyRegistrationInput } = await import("@/lib/registration");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE", minAge: 6, maxAge: 12 });
    const bad = familyRegistrationInput.parse(family(f.offer.slug, f.variant.id, f.group.id, [{ firstName: "Léa", birthDate: "2016-05-10" }, { firstName: "Bébé", birthDate: "2024-01-01" }], "Acacias2026"));
    await expect(createFamilyRegistrations(bad, { householdIds: [] })).rejects.toThrow(/Bébé/);
    expect(await db.select().from(schema.registrations)).toHaveLength(0);
    expect(await db.select().from(schema.users)).toHaveLength(0);
    const weak = familyRegistrationInput.parse(family(f.offer.slug, f.variant.id, f.group.id, [{ firstName: "Léa", birthDate: "2016-05-10" }], "court"));
    await expect(createFamilyRegistrations(weak, { householdIds: [] })).rejects.toMatchObject({ code: "WEAK_PASSWORD" });
  });

  it("rubriques et exports", async () => {
    const { offerCategory } = await import("@/lib/catalog");
    expect(offerCategory({ category: null, kind: "CAMP", sport: "MULTI" })).toBe("stages");
    expect(offerCategory({ category: null, kind: "CAMP", sport: "PADEL" })).toBe("padel");
    expect(offerCategory({ category: null, kind: "SCHOOL", sport: "DUO" })).toBe("tennis");
    expect(offerCategory({ category: "stages", kind: "SCHOOL", sport: "TENNIS" })).toBe("stages");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    await pay(r.registrationId);
    const { DATASETS, runExport } = await import("@/lib/exports");
    for (const k of Object.keys(DATASETS)) {
      const out = await runExport(k);
      expect(out.headers.length).toBeGreaterThan(0);
      if (["inscriptions", "paiements", "participants", "familles"].includes(k)) expect(out.rows.length).toBeGreaterThan(0);
      for (const row of out.rows) expect(row.length).toBe(out.headers.length);
    }
    expect(JSON.stringify(await runExport("familles"))).not.toMatch(/scrypt/);
  });
});

describe("Équipe", () => {
  it("connexion équipe par mot de passe seul (pas de code à 6 chiffres)", async () => {
    const [u] = await db.insert(schema.users).values({ email: "coach@example.invalid", staffRole: "COACH", passwordHash: hashPassword("Coach2026x") }).returning();
    expect((await authenticate("coach@example.invalid", "Coach2026x"))?.id).toBe(u.id);
    const { token } = await createSession(u.id, { staff: true });
    expect((await getSessionByToken(token))?.mfaVerified).toBe(true);
  });
});

describe("Statistiques, comptoir et réinscriptions", () => {
  it("classement des offres, clients actifs / perdus / nouveaux à la même date", async () => {
    const { offerRanking, clientsAt, referencePeriod, shiftYear } = await import("@/lib/metrics");
    expect(shiftYear("2028-02-29")).toBe("2027-02-28");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const g = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const mk = async (slug: string, v: string, grp: string, name: string, email: string) => {
      const inp = childInput({ offerSlug: slug, variantId: v, groupIds: [grp] }, { firstName: name });
      inp.guardian!.email = email;
      const r = await createRegistration(inp, guest); await pay(r.registrationId); return r;
    };
    const a = await mk(f.offer.slug, f.variant.id, f.group.id, "A", "a@example.invalid");
    const b = await mk(f.offer.slug, f.variant.id, f.group.id, "B", "b@example.invalid");
    const c = await mk(g.offer.slug, g.variant.id, g.group.id, "C", "c@example.invalid");
    // B et C étaient déjà clients il y a un an ; C n'est plus revenu (sa seule inscription date d'il y a 13 mois)
    const ago = (days: number) => new Date(Date.now() - days * 86400_000);
    await db.update(schema.registrations).set({ confirmedAt: ago(380) }).where(eq(schema.registrations.id, c.registrationId));
    const [oldB] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, b.registrationId));
    await db.insert(schema.registrations).values({ ...oldB, id: undefined as never, reference: "OLD-B", periodKey: "old", status: "CONFIRMED", confirmedAt: ago(370) });
    const today = todayParis();
    const cl = await clientsAt(today);
    expect(cl).toMatchObject({ active: 2, activeRef: 2, newClients: 1, retained: 1, lost: 1, retentionRate: 50 });
    expect(cl.lostIds).toEqual([c.householdId]);
    void a;
    const p = { from: addDays(today, -30), to: today };
    const rank = await offerRanking(p, referencePeriod(p));
    expect(rank[0]).toMatchObject({ offerId: f.offer.id, registrations: 2 });
    expect(rank.find((r) => r.offerId === g.offer.id)?.registrations).toBe(0);
  });

  it("encaissement au comptoir : commande préparée, paiement enregistré, inscription confirmée", async () => {
    const { collectAtDesk } = await import("@/lib/registration");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE", priceCents: 22000 });
    const r = await createRegistration(childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }), guest);
    const [staff] = await db.insert(schema.users).values({ email: "accueil@example.invalid", staffRole: "REGISTRAR" }).returning();
    await expect(collectAtDesk({ registrationId: r.registrationId, method: "CHEQUE", actorId: staff.id })).rejects.toThrow(/chèque/);
    await collectAtDesk({ registrationId: r.registrationId, method: "CARD", proofNote: "ticket 0042", actorId: staff.id });
    expect(await reg(r.registrationId)).toMatchObject({ status: "CONFIRMED", financialStatus: "PAID" });
    const [p] = await db.select().from(schema.payments);
    expect(p).toMatchObject({ method: "CARD", provider: "manual", amountCents: 22000 });
    expect(p.proofNote).toMatch(/CB terminal du club — ticket 0042/);
    expect((await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.template, "offline_reserved")))).toHaveLength(0);
    await expect(collectAtDesk({ registrationId: r.registrationId, method: "CASH", actorId: staff.id })).rejects.toThrow(/déjà réglée/);
  });

  it("réinscription : public ciblé, consentement respecté, pas de double envoi", async () => {
    const { reenrollmentAudience, sendReenrollment } = await import("@/lib/reenrollment");
    const f = await makeSchoolOffer({ licence: "NOT_APPLICABLE" });
    const yes = childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }, { firstName: "Oui" });
    yes.guardian!.email = "oui@example.invalid"; yes.consents.marketing = true;
    const no = childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }, { firstName: "Non" });
    no.guardian!.email = "non@example.invalid";
    for (const i of [yes, no]) { const r = await createRegistration(i, guest); await pay(r.registrationId); }
    const today = todayParis();
    const aud = { from: addDays(today, -10), to: today, excludeSince: null, onlyMarketing: true, category: null };
    expect((await reenrollmentAudience(aud)).map((x) => x.email)).toEqual(["oui@example.invalid"]);
    expect(await reenrollmentAudience({ ...aud, onlyMarketing: false })).toHaveLength(2);
    expect(await reenrollmentAudience({ ...aud, onlyMarketing: false, excludeSince: today })).toHaveLength(0); // déjà réinscrits depuis aujourd'hui
    const [admin] = await db.insert(schema.users).values({ email: "adm@example.invalid", staffRole: "ADMIN" }).returning();
    const s1 = await sendReenrollment({ audience: { ...aud, onlyMarketing: false }, campaignCode: "Reinscription 2027", campaignName: "Réinscriptions", subject: "Ouvert", message: "Bonjour {contact}, {prenoms}", actorId: admin.id });
    const s2 = await sendReenrollment({ audience: { ...aud, onlyMarketing: false }, campaignCode: "Reinscription 2027", campaignName: "Réinscriptions", subject: "Ouvert", message: "Bonjour {contact}, {prenoms}", actorId: admin.id });
    expect([s1.queued, s2.queued]).toEqual([2, 0]);
    expect(s1.url).toContain("c=reinscription-2027");
    const mails = await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.template, "reenrollment"));
    expect(mails[0].text).toMatch(/Bonjour Claire Martin, (Oui|Non)/);
    // Une inscription arrivant par ce lien est rattachée à la campagne
    const viaLink = childInput({ offerSlug: f.offer.slug, variantId: f.variant.id, groupIds: [f.group.id] }, { firstName: "Lien" }, { source: { campaign: "reinscription-2027" } });
    const r = await createRegistration(viaLink, guest);
    expect((await reg(r.registrationId)).source).toBe("CAMPAIGN");
  });
});
