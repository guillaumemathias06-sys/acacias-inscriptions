"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { changePrice, deleteDraftOffer, duplicateOffer, publishOffer, setOfferStatus } from "@/lib/admin-offers";
import { releaseSeats, reserveSeats } from "@/lib/capacity";
import { addDays, isoWeekday, parisToUtc } from "@/lib/dates";
import { HttpError } from "@/lib/errors";
import { parseEurosToCents } from "@/lib/money";
import { applyPaymentSucceeded, createRefund, flagException, recomputeFinancialStatus } from "@/lib/payments/ledger";
import { assignPlacement, cancelRegistration, promoteWaitlist } from "@/lib/registration";
import { formatted } from "@/lib/sequence";
import { parseCsv } from "@/lib/csv";
import { randomToken } from "@/lib/crypto";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string) => (s(fd, k) === "" ? null : Number(s(fd, k)));
const d = (fd: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s(fd, k)) ? s(fd, k) : null);
const back = (path: string, msg: string, ok = true): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${ok ? "ok" : "erreur"}=${encodeURIComponent(msg)}`);

async function guard<T>(path: string, fn: () => Promise<T>, okMsg: string) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof HttpError) back(path, e.message, false);
    if (e && typeof e === "object" && "digest" in e) throw e; // redirect()
    console.error(e);
    back(path, "Action impossible : " + (e instanceof Error ? e.message : "erreur"), false);
  }
  revalidatePath(path.split("?")[0]);
  back(path, okMsg);
}

// ───────── Offres ─────────
export async function createOffer(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const slug = s(fd, "slug").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
  if (!slug || !s(fd, "title")) back("/admin/offres/nouvelle", "Titre et identifiant d'URL obligatoires.", false);
  const [o] = await db.insert(schema.offers).values({
    slug, title: s(fd, "title"), sport: s(fd, "sport") as never, audience: s(fd, "audience") as never, kind: s(fd, "kind") as never, status: "DRAFT",
    levels: ["Débutant", "Initiation", "Intermédiaire", "Confirmé", "Compétition", "Je ne sais pas"],
  }).onConflictDoNothing().returning();
  if (!o) back("/admin/offres/nouvelle", "Cet identifiant d'URL existe déjà.", false);
  await audit(db, { actorId: ctx.user.id, action: "offer.create", entity: "offer", entityId: o.id, after: { slug } });
  redirect(`/admin/offres/${o.id}`);
}

export async function updateOffer(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "offerId");
  const path = `/admin/offres/${id}`;
  await guard(path, async () => {
    const [before] = await db.select().from(schema.offers).where(eq(schema.offers.id, id));
    const kind = s(fd, "kind") as "SCHOOL" | "CAMP" | "KIDS_CLUB" | "OTHER";
    const values = {
      title: s(fd, "title"), sport: s(fd, "sport") as never, audience: s(fd, "audience") as never, kind,
      seasonId: s(fd, "seasonId") || null, summary: s(fd, "summary") || null, description: s(fd, "description") || null, includes: s(fd, "includes") || null,
      levels: s(fd, "levels").split(",").map((x) => x.trim()).filter(Boolean),
      minAge: n(fd, "minAge"), maxAge: n(fd, "maxAge"), minBirthYear: n(fd, "minBirthYear"), maxBirthYear: n(fd, "maxBirthYear"), ageReferenceDate: d(fd, "ageReferenceDate"),
      placementMode: s(fd, "placementMode") as never, licenceRequirement: s(fd, "licenceRequirement") as never, licenceSport: s(fd, "licenceSport") || null,
      allowInstallments: kind !== "CAMP" && fd.get("allowInstallments") === "on", minParticipants: n(fd, "minParticipants"),
      termsText: s(fd, "termsText") || null, cancellationPolicy: s(fd, "cancellationPolicy") || null, photoUrl: s(fd, "photoUrl") || null, archivedNote: s(fd, "archivedNote") || null,
    };
    await db.update(schema.offers).set(values).where(eq(schema.offers.id, id));
    await audit(db, { actorId: ctx.user.id, action: "offer.update", entity: "offer", entityId: id, before, after: values });
  }, "Offre enregistrée.");
}

export async function offerStatusAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "offerId");
  const op = s(fd, "op");
  const path = `/admin/offres/${id}`;
  if (op === "delete") {
    await guard("/admin/offres", () => deleteDraftOffer(id, ctx.user.id), "Brouillon supprimé.");
  }
  if (op === "duplicate") {
    let copyId = "";
    try { copyId = (await duplicateOffer(id, ctx.user.id)).id; } catch (e) { if (e instanceof HttpError) back(path, e.message, false); throw e; }
    redirect(`/admin/offres/${copyId}?ok=${encodeURIComponent("Copie créée en brouillon.")}`);
  }
  await guard(path, async () => {
    if (op === "publish") await publishOffer(id, ctx.user.id);
    else if (op === "unpublish") await setOfferStatus(id, "UNPUBLISHED", ctx.user.id);
    else if (op === "archive") await setOfferStatus(id, "ARCHIVED", ctx.user.id, s(fd, "archivedNote") || undefined);
    else if (op === "draft") await setOfferStatus(id, "DRAFT", ctx.user.id);
  }, "Statut mis à jour.");
}

function parseComponents(text: string) {
  // Une ligne par activité : SPORT | libellé | minutes   (SPORT = TENNIS, PADEL ou MULTI)
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [sp, label, min] = l.split("|").map((x) => x.trim());
    if (!["TENNIS", "PADEL", "MULTI"].includes(sp) || !label) throw new HttpError(422, `Composante invalide : « ${l} » (format : TENNIS | Tennis 1 h | 60)`);
    return { sport: sp as "TENNIS", label, ...(min ? { minutes: Number(min) } : {}) };
  });
}

export async function saveVariant(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const offerId = s(fd, "offerId");
  const path = `/admin/offres/${offerId}#variantes`;
  await guard(path, async () => {
    const values = { label: s(fd, "label"), format: s(fd, "format") || null, unit: s(fd, "unit") as never, components: parseComponents(s(fd, "components")),
      displayPriceNote: s(fd, "displayPriceNote") || null, sortOrder: n(fd, "sortOrder") ?? 0, active: fd.get("active") === "on" };
    if (!values.label) throw new HttpError(422, "Libellé obligatoire.");
    const variantId = s(fd, "variantId");
    if (variantId) {
      await db.update(schema.offerVariants).set(values).where(and(eq(schema.offerVariants.id, variantId), eq(schema.offerVariants.offerId, offerId)));
      await audit(db, { actorId: ctx.user.id, action: "variant.update", entity: "offer_variant", entityId: variantId, after: values });
    } else {
      const [v] = await db.insert(schema.offerVariants).values({ ...values, offerId }).returning();
      await changePrice(v.id, parseEurosToCents(s(fd, "price")), ctx.user.id);
    }
  }, "Formule enregistrée.");
}

export async function newPriceVersion(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  const offerId = s(fd, "offerId");
  await guard(`/admin/offres/${offerId}#variantes`, async () => {
    const validFrom = d(fd, "validFrom") ? parisToUtc(d(fd, "validFrom")!, "00:00") : new Date();
    await changePrice(s(fd, "variantId"), parseEurosToCents(s(fd, "price")), ctx.user.id, validFrom);
  }, "Nouveau tarif enregistré (les inscriptions engagées conservent leur prix).");
}

export async function saveOption(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const offerId = s(fd, "offerId");
  await guard(`/admin/offres/${offerId}#options`, async () => {
    const values = { code: s(fd, "code").toLowerCase().replace(/[^a-z0-9-]/g, "-"), label: s(fd, "label"), unit: s(fd, "unit") as never,
      priceCents: parseEurosToCents(s(fd, "price")), dayPriceCents: parseEurosToCents(s(fd, "dayPrice")), eligibleForDay: fd.get("eligibleForDay") === "on", active: fd.get("active") === "on" };
    if (values.eligibleForDay && values.dayPriceCents === null) throw new HttpError(422, "Renseignez le tarif journalier pour proposer l'option à la journée.");
    const id = s(fd, "optionId");
    if (id) await db.update(schema.offerOptions).set(values).where(and(eq(schema.offerOptions.id, id), eq(schema.offerOptions.offerId, offerId)));
    else await db.insert(schema.offerOptions).values({ ...values, offerId });
    await audit(db, { actorId: ctx.user.id, action: "option.save", entity: "offer", entityId: offerId, after: values });
  }, "Option enregistrée.");
}

export async function savePlan(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  const offerId = s(fd, "offerId");
  await guard(`/admin/offres/${offerId}#echeanciers`, async () => {
    const count = Number(s(fd, "installmentCount"));
    const dates = s(fd, "laterDueDates").split(/[\s,;]+/).filter(Boolean);
    if (!Number.isInteger(count) || count < 2 || count > 12) throw new HttpError(422, "Nombre d'échéances entre 2 et 12.");
    if (dates.length !== count - 1 || dates.some((x) => !/^\d{4}-\d{2}-\d{2}$/.test(x))) throw new HttpError(422, `Saisissez ${count - 1} date(s) AAAA-MM-JJ pour les échéances 2 à ${count}.`);
    const values = { label: s(fd, "label") || `${count} fois`, installmentCount: count, laterDueDates: dates.sort(), feeCents: parseEurosToCents(s(fd, "fee")) ?? 0, active: fd.get("active") === "on" };
    const id = s(fd, "planId");
    if (id) await db.update(schema.paymentPlanOptions).set(values).where(eq(schema.paymentPlanOptions.id, id));
    else await db.insert(schema.paymentPlanOptions).values({ ...values, offerId });
    await audit(db, { actorId: ctx.user.id, action: "plan.save", entity: "offer", entityId: offerId, after: values });
  }, "Échéancier enregistré.");
}

export async function saveGroup(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const offerId = s(fd, "offerId");
  await guard(`/admin/offres/${offerId}#groupes`, async () => {
    const values = {
      name: s(fd, "name"), sport: (s(fd, "sport") || null) as never, level: s(fd, "level") || null, weekday: n(fd, "weekday"),
      startTime: s(fd, "startTime") || null, endTime: s(fd, "endTime") || null, location: s(fd, "location") || null,
      coachId: s(fd, "coachId") || null, capacityMin: n(fd, "capacityMin"), capacityMax: n(fd, "capacityMax"), periodLabel: s(fd, "periodLabel") || null, open: fd.get("open") === "on",
    };
    if (!values.name) throw new HttpError(422, "Nom du groupe obligatoire.");
    const variantIds = fd.getAll("variantIds").map(String);
    let id = s(fd, "groupId");
    if (id) {
      const [before] = await db.select().from(schema.groups).where(eq(schema.groups.id, id));
      await db.update(schema.groups).set(values).where(eq(schema.groups.id, id));
      await db.delete(schema.groupVariants).where(eq(schema.groupVariants.groupId, id));
      if (before.capacityMax !== values.capacityMax) {
        await audit(db, { actorId: ctx.user.id, action: "group.capacity", entity: "group", entityId: id, before: { capacityMax: before.capacityMax }, after: { capacityMax: values.capacityMax } });
        if ((values.capacityMax ?? 0) > (before.capacityMax ?? 0)) await promoteWaitlist(id);
      }
    } else {
      id = (await db.insert(schema.groups).values({ ...values, offerId }).returning())[0].id;
    }
    if (variantIds.length) await db.insert(schema.groupVariants).values(variantIds.map((variantId) => ({ groupId: id, variantId })));
  }, "Groupe enregistré.");
}

/** Génère les séances datées : hebdomadaire entre deux dates (exclusions de saison retirées) ou liste explicite. */
export async function generateSessions(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const groupId = s(fd, "groupId");
  const [g] = await db.select().from(schema.groups).where(eq(schema.groups.id, groupId));
  const path = `/admin/offres/${g.offerId}#groupes`;
  await guard(path, async () => {
    const start = s(fd, "startTime") || g.startTime; const end = s(fd, "endTime") || g.endTime;
    if (!start || !end) throw new HttpError(422, "Horaires de début et de fin requis.");
    let dates: string[] = [];
    const explicit = s(fd, "dates").split(/[\s,;]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
    if (explicit.length) dates = explicit;
    else {
      const from = d(fd, "from"); const to = d(fd, "to");
      if (!from || !to || !g.weekday) throw new HttpError(422, "Période (du/au) et jour de la semaine du groupe requis, ou liste de dates.");
      for (let x = from; x <= to; x = addDays(x, 1)) if (isoWeekday(x) === g.weekday) dates.push(x);
    }
    const [o] = await db.select().from(schema.offers).where(eq(schema.offers.id, g.offerId));
    const excluded = new Set<string>();
    if (o.seasonId) (await db.select().from(schema.seasons).where(eq(schema.seasons.id, o.seasonId)))[0]?.excludedDates.forEach((x) => excluded.add(x));
    s(fd, "exclude").split(/[\s,;]+/).filter(Boolean).forEach((x) => excluded.add(x));
    const kept = dates.filter((x) => !excluded.has(x));
    if (kept.length === 0) throw new HttpError(422, "Aucune date retenue.");
    await db.insert(schema.activitySessions).values(kept.map((date) => ({ groupId, date, startsAt: parisToUtc(date, start), endsAt: parisToUtc(date, end) }))).onConflictDoNothing();
    await audit(db, { actorId: ctx.user.id, action: "sessions.generate", entity: "group", entityId: groupId, after: { count: kept.length, excluded: dates.length - kept.length } });
  }, "Séances générées (dates exclues retirées).");
}

export async function cancelSession(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "sessionId");
  const [se] = await db.update(schema.activitySessions).set({ cancelled: true, note: s(fd, "note") || "Annulée" }).where(eq(schema.activitySessions.id, id)).returning();
  await audit(db, { actorId: ctx.user.id, action: "session.cancel", entity: "activity_session", entityId: id });
  back(`/admin/groupes/${se.groupId}`, "Séance annulée.");
}

export async function createCampaign(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const offerId = s(fd, "offerId");
  await guard(`/admin/offres/${offerId}#liens`, async () => {
    const code = s(fd, "code").toLowerCase().replace(/[^a-z0-9-]/g, "-");
    if (!code) throw new HttpError(422, "Code obligatoire.");
    await db.insert(schema.campaigns).values({ code, name: s(fd, "name") || code, channel: s(fd, "channel") || null, offerId });
    await audit(db, { actorId: ctx.user.id, action: "campaign.create", entity: "campaign", entityId: code });
  }, "Campagne créée.");
}

// ───────── Saisons & licences ─────────
export async function saveSeason(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  await guard("/admin/saisons", async () => {
    const values = { name: s(fd, "name"), startDate: d(fd, "startDate"), endDate: d(fd, "endDate"), ageReferenceDate: d(fd, "ageReferenceDate"),
      excludedDates: s(fd, "excludedDates").split(/[\s,;]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort(), status: s(fd, "status") as never, notes: s(fd, "notes") || null };
    const id = s(fd, "seasonId");
    if (id) await db.update(schema.seasons).set(values).where(eq(schema.seasons.id, id));
    else await db.insert(schema.seasons).values(values);
    await audit(db, { actorId: ctx.user.id, action: "season.save", entity: "season", entityId: id || values.name, after: values });
  }, "Saison enregistrée.");
}

export async function saveLicenceRate(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  await guard("/admin/saisons", async () => {
    const values = { seasonId: s(fd, "seasonId"), sport: s(fd, "sport"), label: s(fd, "label"), minAge: n(fd, "minAge"), maxAge: n(fd, "maxAge"),
      amountCents: parseEurosToCents(s(fd, "amount")), ageRuleNote: s(fd, "ageRuleNote") || null, validated: fd.get("validated") === "on" };
    const id = s(fd, "rateId");
    const before = id ? (await db.select().from(schema.licenceRates).where(eq(schema.licenceRates.id, id)))[0] : null;
    if (id) await db.update(schema.licenceRates).set(values).where(eq(schema.licenceRates.id, id));
    else await db.insert(schema.licenceRates).values(values);
    await audit(db, { actorId: ctx.user.id, action: "licence_rate.save", entity: "licence_rate", entityId: id || null, before, after: values });
  }, "Tarif de licence enregistré.");
}

// ───────── Inscriptions ─────────
const regPath = (id: string) => `/admin/inscriptions/${id}`;

export async function placementAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => assignPlacement(id, fd.getAll("groupIds").map(String), ctx.user.id), "Groupe proposé : lien de validation et de paiement envoyé.");
}

/** Changement de groupe d'une inscription confirmée (contrôle de capacité et de conflits). */
export async function changeGroupAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, id)).for("update");
    if (reg.status !== "CONFIRMED") throw new HttpError(409, "Réservé aux inscriptions confirmées (sinon utilisez le placement).");
    const compId = s(fd, "componentId"); const groupId = s(fd, "groupId");
    const [link] = await tx.select().from(schema.groupVariants).where(and(eq(schema.groupVariants.groupId, groupId), eq(schema.groupVariants.variantId, reg.variantId)));
    if (!link) throw new HttpError(422, "Groupe non rattaché à cette formule.");
    const [comp] = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.id, compId));
    const oldGroup = comp.groupId;
    await tx.update(schema.registrationComponents).set({ groupId }).where(eq(schema.registrationComponents.id, compId));
    const res = await reserveSeats(tx, reg, "CONFIRMED", null);
    if (!res.ok) throw new HttpError(409, res.reason === "FULL" ? "Groupe complet." : res.detail ?? "Changement impossible.");
    await tx.update(schema.groupMemberships).set({ active: false, endedAt: new Date() }).where(and(eq(schema.groupMemberships.componentId, compId), eq(schema.groupMemberships.active, true)));
    await tx.insert(schema.groupMemberships).values({ groupId, componentId: compId, participantId: reg.participantId });
    await audit(tx, { actorId: ctx.user.id, action: "registration.change_group", entity: "registration", entityId: id, before: { groupId: oldGroup }, after: { groupId } });
  }), "Groupe modifié.");
}

export async function cancelRegistrationAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => cancelRegistration(id, s(fd, "reason") || "Annulation par le club", ctx.user.id), "Inscription annulée. Le remboursement éventuel est une action séparée.");
}

export async function decideCancellationRequest(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    const accepted = s(fd, "decision") === "accepted";
    await db.update(schema.cancellationRequests).set({ status: accepted ? "accepted" : "refused", decisionNote: s(fd, "note") || null, decidedById: ctx.user.id, decidedAt: new Date() })
      .where(eq(schema.cancellationRequests.id, s(fd, "requestId")));
    await audit(db, { actorId: ctx.user.id, action: `cancellation.${accepted ? "accept" : "refuse"}`, entity: "registration", entityId: id });
    if (accepted) await cancelRegistration(id, `Demande de la famille acceptée${s(fd, "note") ? ` : ${s(fd, "note")}` : ""}`, ctx.user.id);
  }, "Décision enregistrée.");
}

export async function licenceAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    const licId = s(fd, "licenceId");
    const [before] = await db.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.id, licId));
    const values = { status: s(fd, "status") as never, number: s(fd, "number") || before.number, licenceType: s(fd, "licenceType") || before.licenceType, verifiedById: ctx.user.id, verifiedAt: new Date() };
    await db.update(schema.licenceRecords).set(values).where(eq(schema.licenceRecords.id, licId));
    await audit(db, { actorId: ctx.user.id, action: "licence.update", entity: "licence_record", entityId: licId, before, after: values });
  }, "Licence mise à jour.");
}

/** Facture un supplément licence après vérification (commande séparée, paiement en une fois). */
export async function billLicenceAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => db.transaction(async (tx) => {
    const amount = parseEurosToCents(s(fd, "amount"));
    if (!amount) throw new HttpError(422, "Montant requis.");
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, id)).for("update");
    const [lic] = await tx.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, id));
    if (lic?.feeBilled) throw new HttpError(409, "Licence déjà facturée.");
    const [order] = await tx.insert(schema.orders).values({ number: await formatted(tx, "CMD", new Date().getFullYear()), registrationId: id, householdId: reg.householdId,
      totalCents: amount, paymentMode: "SINGLE", status: "committed", provider: "manual" }).returning();
    await tx.insert(schema.orderItems).values({ orderId: order.id, category: "LICENCE", label: "Supplément licence (après vérification)", unitCents: amount, quantity: 1, amountCents: amount });
    await tx.update(schema.registrations).set({ totalCents: (reg.totalCents ?? 0) + amount }).where(eq(schema.registrations.id, id));
    if (lic) await tx.update(schema.licenceRecords).set({ feeCents: amount, feeBilled: true, status: "TO_CREATE" }).where(eq(schema.licenceRecords.id, lic.id));
    await recomputeFinancialStatus(tx, id);
    await audit(tx, { actorId: ctx.user.id, action: "licence.bill", entity: "registration", entityId: id, after: { amount } });
  }), "Supplément licence ajouté au dossier (à encaisser).");
}

export async function manualPaymentAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    const amount = parseEurosToCents(s(fd, "amount"));
    if (!amount || amount <= 0) throw new HttpError(422, "Montant invalide.");
    const proof = s(fd, "proofNote");
    if (!proof) throw new HttpError(422, "Justificatif obligatoire (n° de chèque, référence de virement…).");
    const [order] = await db.select().from(schema.orders).where(and(eq(schema.orders.registrationId, id), inArray(schema.orders.status, ["committed", "open"]))).orderBy(sql`created_at desc`).limit(1);
    if (!order) throw new HttpError(409, "Aucune commande : démarrez d'abord une commande (récapitulatif) pour cette inscription.");
    const installmentId = s(fd, "installmentId") || null;
    await applyPaymentSucceeded({ provider: "manual", providerRef: null, orderId: order.id, installmentId, amountCents: amount, method: s(fd, "method") as never,
      receivedAt: d(fd, "receivedAt") ? parisToUtc(d(fd, "receivedAt")!, "12:00") : new Date(), recordedById: ctx.user.id, proofNote: proof });
    await audit(db, { actorId: ctx.user.id, action: "payment.manual", entity: "registration", entityId: id, after: { amount, method: s(fd, "method"), proof } });
  }, "Encaissement enregistré.");
}

/** Prépare une commande sans paiement en ligne (pour un encaissement manuel au club). */
export async function prepareManualOrder(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, id)).for("update");
    const { computeQuote } = await import("@/lib/pricing");
    const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
    const [variant] = await tx.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
    const [p] = await tx.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
    const [lic] = await tx.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, id));
    const quote = await computeQuote(tx, { offer, variant, birthDate: p.birthDate, dayCount: reg.selectedDates.length, optionCodes: reg.optionCodes,
      licenceDeclaration: lic?.declaration ?? null, licenceWanted: (lic?.feeCents ?? 0) > 0, paymentMode: "SINGLE" });
    const res = await reserveSeats(tx, reg, "HOLD", new Date(Date.now() + 7 * 86400_000));
    if (!res.ok) throw new HttpError(409, res.reason === "FULL" ? "Groupe complet." : res.detail ?? "Places indisponibles.");
    const [order] = await tx.insert(schema.orders).values({ number: await formatted(tx, "CMD", new Date().getFullYear()), registrationId: id, householdId: reg.householdId,
      totalCents: quote.totalCents, paymentMode: "SINGLE", status: "open", provider: "manual", checkoutExpiresAt: new Date(Date.now() + 7 * 86400_000) }).returning();
    await tx.insert(schema.orderItems).values(quote.items.map((i) => ({ orderId: order.id, ...i })));
    await tx.update(schema.registrations).set({ status: "PENDING_PAYMENT", totalCents: quote.totalCents, snapshot: { quote, frozenAt: new Date().toISOString(), manual: true }, holdExpiresAt: order.checkoutExpiresAt })
      .where(eq(schema.registrations.id, id));
    await audit(tx, { actorId: ctx.user.id, action: "order.manual_prepare", entity: "registration", entityId: id, after: { total: quote.totalCents } });
  }), "Commande préparée (place réservée 7 jours) : enregistrez l'encaissement.");
}

export async function refundAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    const amount = parseEurosToCents(s(fd, "amount"));
    if (!s(fd, "reason")) throw new HttpError(422, "Motif obligatoire.");
    await createRefund({ paymentId: s(fd, "paymentId"), amountCents: amount ?? 0, reason: s(fd, "reason"), actorId: ctx.user.id, idempotencyKey: s(fd, "idempotencyKey") || randomToken(12) });
  }, "Remboursement enregistré.");
}

export async function resolveExceptionAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, id));
    await db.update(schema.registrations).set({ exceptionNote: `${reg.exceptionNote ?? ""}\n${new Date().toISOString()} — Traitée : ${s(fd, "note")}`.trim() }).where(eq(schema.registrations.id, id));
    await audit(db, { actorId: ctx.user.id, action: "registration.exception_resolved", entity: "registration", entityId: id, after: { note: s(fd, "note") } });
  }, "Note ajoutée.");
}

export async function confirmWithoutPayment(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), () => db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, id)).for("update");
    if (reg.status !== "PENDING_VALIDATION") throw new HttpError(409, "Réservé aux dossiers en attente de validation.");
    const res = await reserveSeats(tx, reg, "CONFIRMED", null);
    if (!res.ok) throw new HttpError(409, "Aucune place disponible : proposez un autre groupe ou remboursez.");
    await tx.update(schema.registrations).set({ status: "CONFIRMED", confirmedAt: new Date() }).where(eq(schema.registrations.id, id));
    await audit(tx, { actorId: ctx.user.id, action: "registration.validate", entity: "registration", entityId: id });
  }), "Inscription validée.");
}

// ───────── Présences ─────────
export async function attendanceAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "COACH"]);
  const sessionId = s(fd, "sessionId");
  const [se] = await db.select({ s: schema.activitySessions, g: schema.groups }).from(schema.activitySessions)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.activitySessions.groupId)).where(eq(schema.activitySessions.id, sessionId));
  if (ctx.user.staffRole === "COACH" && se.g.coachId !== ctx.user.id) redirect("/admin/groupes?erreur=Groupe+non+attribué");
  const entries = [...fd.entries()].filter(([k]) => k.startsWith("p:"));
  for (const [k, v] of entries) {
    const participantId = k.slice(2);
    if (!["PRESENT", "ABSENT", "EXCUSED"].includes(String(v))) continue;
    await db.insert(schema.attendance).values({ sessionId, participantId, status: v as never, recordedById: ctx.user.id })
      .onConflictDoUpdate({ target: [schema.attendance.sessionId, schema.attendance.participantId], set: { status: v as never, recordedById: ctx.user.id, recordedAt: new Date() } });
  }
  back(`/admin/groupes/${se.g.id}?seance=${sessionId}`, "Présences enregistrées.");
}

// ───────── Équipe ─────────
export async function staffAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  await guard("/admin/equipe", async () => {
    const op = s(fd, "op");
    if (op === "add") {
      const email = s(fd, "email").toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(422, "Email invalide.");
      await db.insert(schema.users).values({ email, staffRole: s(fd, "role") as never, firstName: s(fd, "firstName") || null, lastName: s(fd, "lastName") || null })
        .onConflictDoUpdate({ target: schema.users.email, set: { staffRole: s(fd, "role") as never, disabledAt: null } });
    } else {
      const userId = s(fd, "userId");
      if (userId === ctx.user.id && op !== "role") throw new HttpError(409, "Action impossible sur votre propre compte.");
      if (op === "disable") { await db.update(schema.users).set({ disabledAt: new Date(), staffRole: null }).where(eq(schema.users.id, userId)); await db.delete(schema.authSessions).where(eq(schema.authSessions.userId, userId)); }
      if (op === "reset-mfa") { await db.update(schema.users).set({ totpSecretEnc: null, totpEnabledAt: null }).where(eq(schema.users.id, userId)); await db.delete(schema.authSessions).where(eq(schema.authSessions.userId, userId)); }
      if (op === "role") await db.update(schema.users).set({ staffRole: s(fd, "role") as never }).where(eq(schema.users.id, userId));
    }
    await audit(db, { actorId: ctx.user.id, action: `staff.${op}`, entity: "user", entityId: s(fd, "userId") || s(fd, "email"), ip: await clientIp() });
  }, "Équipe mise à jour.");
}

// ───────── Reprise de l'ancien parcours ─────────
export async function importLegacy(fd: FormData) {
  const ctx = await requireStaff(["ADMIN"]);
  await guard("/admin/import", async () => {
    const file = fd.get("file") as File | null;
    if (!file || file.size === 0) throw new HttpError(422, "Fichier CSV requis.");
    if (file.size > 2_000_000) throw new HttpError(422, "Fichier trop volumineux (2 Mo max).");
    const rows = parseCsv(await file.text());
    const [header, ...data] = rows;
    const idx = (names: string[]) => header.findIndex((h) => names.some((nm) => h.toLowerCase().includes(nm)));
    const col = { id: idx(["id"]), email: idx(["email", "mail"]), phone: idx(["tél", "tel", "phone"]), child: idx(["enfant", "child", "nom"]), age: idx(["âge", "age"]),
      formula: idx(["formule"]), holidays: idx(["vacances"]), meals: idx(["repas"]), weeks: idx(["semaine"]) };
    if (col.email < 0) throw new HttpError(422, "Colonne email introuvable dans l'en-tête.");
    let inserted = 0, duplicates = 0;
    for (const r of data) {
      const email = (r[col.email] ?? "").trim().toLowerCase();
      if (!email) continue;
      const raw = Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]));
      const get = (i: number) => (i >= 0 ? (r[i] ?? "").trim() || null : null);
      const sourceRowId = get(col.id) ?? `${email}|${get(col.child)}|${get(col.weeks)}`;
      const res = await db.insert(schema.legacyRequests).values({ sourceRowId, parentEmail: email, parentPhone: get(col.phone), childName: get(col.child), childAge: get(col.age),
        formula: get(col.formula), holidays: get(col.holidays), meals: get(col.meals), weeks: get(col.weeks), raw }).onConflictDoNothing().returning();
      if (res.length) inserted++; else duplicates++;
    }
    await audit(db, { actorId: ctx.user.id, action: "legacy.import", entity: "legacy_requests", after: { inserted, duplicates } });
  }, "Import terminé : demandes historiques ajoutées à « à examiner » (non traitées comme des inscriptions payées).");
}

export async function legacyStatus(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  await db.update(schema.legacyRequests).set({ status: s(fd, "status") }).where(eq(schema.legacyRequests.id, s(fd, "id")));
  await audit(db, { actorId: ctx.user.id, action: "legacy.status", entity: "legacy_request", entityId: s(fd, "id"), after: { status: s(fd, "status") } });
  back("/admin/import", "Statut mis à jour.");
}

export async function releaseHoldAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  await guard(regPath(id), async () => {
    await db.transaction((tx) => releaseSeats(tx, id));
    await flagException(db, id, `Réservation libérée manuellement par ${ctx.user.email}`);
  }, "Places libérées.");
}

export async function paymentLinkAction(fd: FormData) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const id = s(fd, "registrationId");
  const { sendPaymentLink } = await import("@/lib/registration");
  await guard(regPath(id), () => sendPaymentLink(id, ctx.user.id), "Lien de paiement envoyé (visible dans l'historique des emails).");
}
