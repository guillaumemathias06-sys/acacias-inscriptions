import { z } from "zod";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { createAccount, findOrCreateUser, normalizeEmail } from "./auth-core";
import { installmentsAllowed } from "./catalog";
import { releaseSeats, reserveSeats } from "./capacity";
import { formatDate, todayParis, formatInstant } from "./dates";
import { queueEmail } from "./email";
import { HttpError } from "./errors";
import { config } from "./env";
import { computeQuote, eligibilityProblem, ageReferenceFor, isMinor } from "./pricing";
import { formatted } from "./sequence";
import { randomToken, sha256 } from "./crypto";
import { audit } from "./audit";
import { cancelOpenOrders, MANDATE_TEXT, registrationContact } from "./payments/ledger";
import { getProvider } from "./payments/provider";

export const TERMS_VERSION = "conditions-v0-a-valider";
export const PRIVACY_VERSION = "confidentialite-v0-a-valider";

const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const trimmed = (max = 200) => z.string().trim().min(1, "Champ obligatoire").max(max);
const optional = (max = 200) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const address = z.object({
  street: trimmed(), street2: optional(), postalCode: z.string().trim().regex(/^[0-9A-Za-z \-]{3,10}$/, "Code postal invalide"),
  city: trimmed(), country: trimmed(80),
});
const phone = z.string().trim().regex(/^[+0-9 ().-]{8,20}$/, "Téléphone invalide");

export const registrationInput = z.object({
  offerSlug: z.string(),
  variantId: z.string().uuid(),
  groupIds: z.array(z.string().uuid()).default([]), // un groupe par composante (mode direct)
  selectedDates: z.array(civilDate).max(30).default([]),
  availability: optional(1000),
  existingParticipantId: z.string().uuid().optional(),
  participant: z.object({
    firstName: trimmed(80), lastName: trimmed(80), birthDate: civilDate,
    email: z.string().trim().email().optional().or(z.literal("").transform(() => undefined)),
    phone: phone.optional().or(z.literal("").transform(() => undefined)),
    address: address.optional(),
    sameAddressAsGuardian: z.boolean().default(false),
    emergencyContactName: optional(120), emergencyContactPhone: phone.optional().or(z.literal("").transform(() => undefined)),
  }),
  guardian: z.object({
    firstName: trimmed(80), lastName: trimmed(80), relationship: trimmed(60), email: z.string().trim().email("Email invalide"), phone,
    address: address,
  }).optional(),
  declaredLevel: z.enum(["Débutant", "Initiation", "Intermédiaire", "Confirmé", "Compétition", "Je ne sais pas"]).or(z.string().max(60)),
  playtomicLevel: optional(60),
  licence: z.object({ declaration: z.enum(["HAS_LICENCE", "NO_LICENCE", "UNKNOWN"]), number: optional(40), licenceType: optional(60), wanted: z.boolean().default(false) }).optional(),
  optionCodes: z.array(z.string().max(40)).max(10).default([]),
  consents: z.object({
    terms: z.literal(true, { message: "Acceptation des conditions requise" }),
    privacyNotice: z.literal(true, { message: "Lecture de l'information de confidentialité requise" }),
    guardianAttestation: z.boolean().default(false),
    marketing: z.boolean().default(false),
    imageRights: z.boolean().default(false),
  }),
  source: z.object({ src: z.enum(["link", "qr", "club"]).optional(), campaign: z.string().max(60).optional() }).default({}),
});
export type RegistrationInput = z.infer<typeof registrationInput>;

type Actor = { householdIds: string[]; staffUserId?: string | null; ip?: string | null };

export async function createRegistration(input: RegistrationInput, actor: Actor, outerTx?: Tx) {
  const run = async (tx: Tx) => {
    const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.slug, input.offerSlug));
    if (!offer) throw new HttpError(404, "Offre introuvable.");
    const isStaff = !!actor.staffUserId;
    if (offer.status !== "PUBLISHED" && !(isStaff && offer.status !== "ARCHIVED")) throw new HttpError(409, "Cette offre n'est pas ouverte aux inscriptions.", "OFFER_CLOSED");
    if (offer.placementMode === "INTEREST") throw new HttpError(409, "Inscription non ouverte : utilisez « Être informé ».");
    const [variant] = await tx.select().from(schema.offerVariants).where(and(eq(schema.offerVariants.id, input.variantId), eq(schema.offerVariants.offerId, offer.id), eq(schema.offerVariants.active, true)));
    if (!variant) throw new HttpError(422, "Formule invalide.");

    const p = input.participant;
    const minor = isMinor(p.birthDate);
    const refDate = await ageReferenceFor(tx, offer);
    const problem = eligibilityProblem(offer, p.birthDate, refDate);
    if (problem) throw new HttpError(422, problem, "NOT_ELIGIBLE");
    if (minor) {
      if (!input.guardian) throw new HttpError(422, "Coordonnées du responsable légal requises pour un mineur.");
      if (!input.consents.guardianAttestation) throw new HttpError(422, "Attestation de responsabilité légale requise.");
      if (!p.sameAddressAsGuardian && !p.address) throw new HttpError(422, "Adresse du participant requise (ou « même adresse que le responsable légal »).");
    } else {
      if (!p.email || !p.phone || !p.address) throw new HttpError(422, "Email, téléphone et adresse postale requis.");
    }
    if (offer.licenceRequirement !== "NOT_APPLICABLE" && offer.licenceRequirement !== "UNSET" && !input.licence) throw new HttpError(422, "Situation de licence à préciser.");
    if (input.licence?.declaration === "HAS_LICENCE" && !input.licence.number) throw new HttpError(422, "Numéro de licence requis si une licence est déclarée.");

    const contactEmail = normalizeEmail(minor ? input.guardian!.email : p.email!);
    const participantAddress = minor && p.sameAddressAsGuardian ? input.guardian!.address : p.address!;

    // Foyer : uniquement un foyer déjà accessible (session vérifiée ou invitée) ; sinon nouveau foyer.
    // Connaître l'email d'une famille ne donne jamais accès à ses dossiers.
    let householdId = actor.householdIds[0];
    let createdHousehold = false;
    if (!householdId) {
      const [h] = await tx.insert(schema.households).values({ label: minor ? `Famille ${input.guardian!.lastName}` : `${p.lastName}` }).returning();
      householdId = h.id;
      createdHousehold = true;
      if (!isStaff) {
        const user = await findOrCreateUser(tx, contactEmail);
        await tx.insert(schema.householdMemberships).values({ householdId, userId: user.id, verifiedAt: null }).onConflictDoNothing();
      }
    }

    // Participant : réutilisé seulement dans le même foyer et avec la même identité complète
    let participantId: string | undefined;
    if (input.existingParticipantId) {
      const [ex] = await tx.select().from(schema.participants).where(and(eq(schema.participants.id, input.existingParticipantId), eq(schema.participants.householdId, householdId)));
      if (!ex) throw new HttpError(403, "Participant inaccessible.");
      participantId = ex.id;
    } else {
      const [same] = await tx.select().from(schema.participants).where(and(
        eq(schema.participants.householdId, householdId),
        sql`lower(${schema.participants.firstName}) = lower(${p.firstName})`,
        sql`lower(${schema.participants.lastName}) = lower(${p.lastName})`,
        eq(schema.participants.birthDate, p.birthDate),
      ));
      participantId = same?.id;
    }
    const participantValues = {
      householdId, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate,
      email: minor ? null : p.email!, phone: minor ? null : p.phone!,
      street: participantAddress.street, street2: participantAddress.street2 ?? null, postalCode: participantAddress.postalCode,
      city: participantAddress.city, country: participantAddress.country,
      emergencyContactName: p.emergencyContactName ?? null, emergencyContactPhone: p.emergencyContactPhone ?? null,
    };
    if (participantId) await tx.update(schema.participants).set(participantValues).where(eq(schema.participants.id, participantId));
    else participantId = (await tx.insert(schema.participants).values(participantValues).returning())[0].id;

    if (minor) {
      const g = input.guardian!;
      const gv = { participantId, householdId, firstName: g.firstName, lastName: g.lastName, relationship: g.relationship, email: normalizeEmail(g.email), phone: g.phone,
        street: g.address.street, street2: g.address.street2 ?? null, postalCode: g.address.postalCode, city: g.address.city, country: g.address.country, isPrimary: true };
      const [existingG] = await tx.select().from(schema.guardianships).where(and(eq(schema.guardianships.participantId, participantId), eq(schema.guardianships.isPrimary, true)));
      if (existingG) await tx.update(schema.guardianships).set(gv).where(eq(schema.guardianships.id, existingG.id));
      else await tx.insert(schema.guardianships).values(gv);
    }

    // Composantes et groupes
    const comps = variant.components.length ? variant.components : [{ sport: (offer.sport === "DUO" ? "TENNIS" : offer.sport) as "TENNIS", label: variant.label }];
    const direct = offer.placementMode === "DIRECT";
    let groupIds: (string | null)[] = comps.map(() => null);
    if (direct) {
      if (input.groupIds.length !== comps.length) throw new HttpError(422, "Choisissez un groupe pour chaque activité de la formule.");
      const gs = await tx.select({ g: schema.groups }).from(schema.groups)
        .innerJoin(schema.groupVariants, and(eq(schema.groupVariants.groupId, schema.groups.id), eq(schema.groupVariants.variantId, variant.id)))
        .where(inArray(schema.groups.id, input.groupIds));
      comps.forEach((c, i) => {
        const g = gs.find((x) => x.g.id === input.groupIds[i])?.g;
        if (!g || !g.open) throw new HttpError(422, "Groupe indisponible pour cette formule.");
        if (g.sport && g.sport !== c.sport) throw new HttpError(422, `Le groupe « ${g.name} » ne correspond pas à l'activité ${c.label}.`);
      });
      if (new Set(input.groupIds).size !== input.groupIds.length) throw new HttpError(422, "Une même séance ne peut couvrir deux activités.");
      groupIds = input.groupIds;
    }
    if (variant.unit === "DAY" && input.selectedDates.length === 0) throw new HttpError(422, "Choisissez au moins une date.");

    const periodKey =
      variant.unit === "DAY" ? `days:${[...input.selectedDates].sort().join(",")}:${groupIds.join(",")}`
      : variant.unit === "WEEK" ? `group:${groupIds.join(",")}`
      : `season:${offer.seasonId ?? "na"}`;

    let campaignId: string | null = null;
    if (input.source.campaign) {
      const [c] = await tx.select().from(schema.campaigns).where(eq(schema.campaigns.code, input.source.campaign));
      campaignId = c?.id ?? null;
    }
    const source = isStaff ? "CLUB" : campaignId ? "CAMPAIGN" : input.source.src === "qr" ? "QR" : input.source.src === "link" ? "GENERAL_LINK" : "UNKNOWN";
    const reference = await formatted(tx, "ACA", new Date().getFullYear());

    let reg: typeof schema.registrations.$inferSelect;
    try {
      [reg] = await tx.insert(schema.registrations).values({
        reference, householdId, participantId, offerId: offer.id, variantId: variant.id, periodKey,
        status: direct ? "DRAFT" : "TO_PLACE",
        declaredLevel: input.declaredLevel, playtomicLevel: input.playtomicLevel ?? null,
        availability: input.availability ?? null, selectedDates: [...input.selectedDates].sort(), optionCodes: input.optionCodes,
        source: source as never, campaignId, createdByUserId: actor.staffUserId ?? null,
      }).returning();
    } catch (e) {
      if (String((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505")
        throw new HttpError(409, "Ce participant est déjà inscrit (ou en cours d'inscription) à cette formule pour cette période.", "DUPLICATE");
      throw e;
    }
    await tx.insert(schema.registrationComponents).values(comps.map((c, i) => ({ registrationId: reg.id, sport: c.sport, label: c.label, minutes: c.minutes ?? null, groupId: groupIds[i] })));

    // Prix indicatif validé dès maintenant (erreurs de tarif / options remontées tôt)
    const quote = await computeQuote(tx, {
      offer, variant, birthDate: p.birthDate, dayCount: input.selectedDates.length, optionCodes: input.optionCodes,
      licenceDeclaration: input.licence?.declaration ?? null, licenceWanted: input.licence?.wanted, paymentMode: "SINGLE",
    });
    await tx.update(schema.registrations).set({ totalCents: quote.totalCents }).where(eq(schema.registrations.id, reg.id));

    if (offer.licenceRequirement !== "NOT_APPLICABLE" && input.licence) {
      await tx.insert(schema.licenceRecords).values({
        participantId, registrationId: reg.id, sport: offer.licenceSport ?? "tennis", seasonLabel: null,
        declaration: input.licence.declaration, number: input.licence.number ?? null, licenceType: input.licence.licenceType ?? null,
        status: quote.licence.status, feeCents: quote.licence.feeCents,
      });
    }
    const consentRows = [
      { kind: "terms", granted: true, textVersion: TERMS_VERSION },
      { kind: "privacy_notice", granted: true, textVersion: PRIVACY_VERSION },
      { kind: "marketing", granted: input.consents.marketing, textVersion: "prospection-v0" },
      { kind: "image_rights", granted: input.consents.imageRights, textVersion: "droit-image-v0" },
      ...(minor ? [{ kind: "guardian_attestation", granted: true, textVersion: "attestation-v0" }] : []),
    ];
    await tx.insert(schema.consents).values(consentRows.map((c) => ({ ...c, householdId, registrationId: reg.id, participantId, ip: actor.ip ?? null })));
    if (!direct) {
      await queueEmail(tx, { to: contactEmail, template: "request_received", registrationId: reg.id, dedupeKey: `request:${reg.id}`,
        data: { participant: `${p.firstName} ${p.lastName}`, offer: offer.title, reference, url: `${config.appUrl}/espace/inscriptions/${reg.id}` } });
    }
    if (isStaff) await audit(tx, { actorId: actor.staffUserId, action: "registration.create_manual", entity: "registration", entityId: reg.id, ip: actor.ip });
    return { registrationId: reg.id, reference, householdId, createdHousehold, contactEmail, next: direct ? ("checkout" as const) : ("placement" as const) };
  };
  return outerTx ? outerTx.transaction(run) : db.transaction(run);
}

// ───────── Inscription familiale : un ou plusieurs participants, compte créé à la première inscription ─────────
const participantEntry = z.object({
  variantId: z.string().uuid(),
  groupIds: z.array(z.string().uuid()).default([]),
  selectedDates: z.array(civilDate).max(30).default([]),
  availability: optional(1000),
  existingParticipantId: z.string().uuid().optional(),
  participant: registrationInput.shape.participant,
  declaredLevel: registrationInput.shape.declaredLevel,
  playtomicLevel: optional(60),
  licence: registrationInput.shape.licence,
  optionCodes: z.array(z.string().max(40)).max(10).default([]),
});
export const familyRegistrationInput = z.object({
  offerSlug: z.string(),
  account: z.object({ password: z.string().max(200) }).optional(),
  guardian: registrationInput.shape.guardian,
  participants: z.array(participantEntry).min(1, "Ajoutez au moins un participant.").max(8, "8 participants maximum par envoi."),
  consents: registrationInput.shape.consents,
  source: registrationInput.shape.source,
});
export type FamilyRegistrationInput = z.infer<typeof familyRegistrationInput>;

/**
 * Crée toutes les inscriptions d'un envoi dans une seule transaction (tout ou rien).
 * Sans session : crée le compte (email du responsable ou de l'adulte + mot de passe) et le foyer.
 */
export async function createFamilyRegistrations(input: FamilyRegistrationInput, actor: { householdIds: string[]; userId?: string | null; staffUserId?: string | null; ip?: string | null }) {
  return db.transaction(async (tx) => {
    let householdIds = actor.householdIds;
    let createdUserId: string | null = null;
    const first = input.participants[0];
    const contactEmail = input.guardian?.email ?? first.participant.email;
    if (householdIds.length === 0 && !actor.staffUserId && actor.userId) {
      // Compte déjà connecté mais sans foyer (compte créé seul) : foyer rattaché à ce compte
      const [h] = await tx.insert(schema.households).values({ label: input.guardian ? `Famille ${input.guardian.lastName}` : first.participant.lastName }).returning();
      await tx.insert(schema.householdMemberships).values({ householdId: h.id, userId: actor.userId, verifiedAt: new Date() });
      householdIds = [h.id];
    }
    if (householdIds.length === 0 && !actor.staffUserId) {
      if (!input.account?.password) throw new HttpError(422, "Choisissez un mot de passe pour créer votre compte.", "PASSWORD_REQUIRED");
      if (!contactEmail) throw new HttpError(422, "Email du responsable requis.");
      const names = input.guardian ?? { firstName: first.participant.firstName, lastName: first.participant.lastName, phone: first.participant.phone };
      const user = await createAccount(tx, contactEmail, input.account.password, { firstName: names.firstName, lastName: names.lastName, phone: names.phone ?? undefined });
      const [h] = await tx.insert(schema.households).values({ label: input.guardian ? `Famille ${input.guardian.lastName}` : first.participant.lastName }).returning();
      // Foyer créé par le titulaire du compte lui-même : rattachement valide d'emblée
      await tx.insert(schema.householdMemberships).values({ householdId: h.id, userId: user.id, verifiedAt: new Date() });
      householdIds = [h.id];
      createdUserId = user.id;
    }
    const results = [];
    for (const [i, p] of input.participants.entries()) {
      const single = registrationInput.parse({
        offerSlug: input.offerSlug, variantId: p.variantId, groupIds: p.groupIds, selectedDates: p.selectedDates, availability: p.availability,
        existingParticipantId: p.existingParticipantId, participant: p.participant, guardian: input.guardian, declaredLevel: p.declaredLevel,
        playtomicLevel: p.playtomicLevel, licence: p.licence, optionCodes: p.optionCodes, consents: input.consents, source: input.source,
      });
      try {
        const r = await createRegistration(single, { ...actor, householdIds }, tx);
        householdIds = [r.householdId];
        results.push(r);
      } catch (e) {
        if (e instanceof HttpError && input.participants.length > 1) {
          throw new HttpError(e.status, `${p.participant.firstName || `Participant ${i + 1}`} : ${e.message}`, e.code);
        }
        throw e;
      }
    }
    return { registrations: results, householdId: householdIds[0], createdUserId, next: results[0].next };
  });
}

/** Démarre (ou reprend) un paiement pour une inscription : réservation temporaire + commande figée. */
export async function startCheckout(opts: { registrationId: string; paymentMode: "SINGLE" | "INSTALLMENTS"; planOptionId?: string | null; mandateAccepted?: boolean; ip?: string | null }) {
  const provider = await getProvider(); // échoue avant toute réservation si le paiement n'est pas configuré
  const holdUntil = new Date(Date.now() + config.holdMinutes * 60_000);
  const prepared = await db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, opts.registrationId)).for("update");
    if (!reg) throw new HttpError(404, "Inscription introuvable.");
    if (!["DRAFT", "PENDING_PAYMENT"].includes(reg.status)) throw new HttpError(409, "Cette inscription n'attend pas de paiement.", "NOT_PAYABLE");
    if (reg.paymentLinkExpiresAt && reg.paymentLinkExpiresAt < new Date()) throw new HttpError(410, "Le lien de paiement a expiré. Contactez le club.", "LINK_EXPIRED");
    const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
    const [variant] = await tx.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
    const [participant] = await tx.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
    if (offer.status === "ARCHIVED") throw new HttpError(409, "Offre archivée.");
    // Règle stage : jamais d'échéancier, même via une requête modifiée
    if (opts.paymentMode === "INSTALLMENTS" && !installmentsAllowed(offer)) throw new HttpError(422, "Cette offre doit être réglée en une seule fois.", "INSTALLMENTS_FORBIDDEN");
    if (opts.paymentMode === "INSTALLMENTS" && !opts.mandateAccepted) throw new HttpError(422, "Autorisation de prélèvement des échéances requise.");
    const [lic] = await tx.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, reg.id));

    const quote = await computeQuote(tx, {
      offer, variant, birthDate: participant.birthDate, dayCount: reg.selectedDates.length, optionCodes: reg.optionCodes,
      licenceDeclaration: lic?.declaration ?? null, licenceWanted: (lic?.feeCents ?? 0) > 0, paymentMode: opts.paymentMode, planOptionId: opts.planOptionId,
    });

    // Waitlist proposée : la place est déjà réservée jusqu'à l'échéance de la proposition
    const [wl] = await tx.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.registrationId, reg.id));
    const until = wl?.status === "OFFERED" && wl.offerExpiresAt && wl.offerExpiresAt > holdUntil ? wl.offerExpiresAt : holdUntil;
    const seat = await reserveSeats(tx, reg, "HOLD", until);
    if (!seat.ok) {
      if (seat.reason === "FULL") return { full: true as const, registration: reg };
      throw new HttpError(409, seat.detail ?? "Aucune séance programmée pour ce groupe.", seat.reason);
    }
    await cancelOpenOrders(tx, reg.id);
    const contact = await registrationContact(tx, reg.id);
    const number = await formatted(tx, "CMD", new Date().getFullYear());
    const [order] = await tx.insert(schema.orders).values({
      number, registrationId: reg.id, householdId: reg.householdId, totalCents: quote.totalCents, paymentMode: opts.paymentMode,
      status: "open", provider: config.paymentProvider === "stripe" ? "stripe" : "simulation", checkoutExpiresAt: until,
    }).returning();
    await tx.insert(schema.orderItems).values(quote.items.map((i) => ({ orderId: order.id, ...i })));
    const snapshot = {
      quote, participantName: contact.participantName, offerTitle: offer.title, contactEmail: contact.email,
      offer: { id: offer.id, title: offer.title, kind: offer.kind, sport: offer.sport, termsText: offer.termsText, cancellationPolicy: offer.cancellationPolicy },
      variant: { id: variant.id, label: variant.label, format: variant.format, unit: variant.unit },
      optionCodes: reg.optionCodes, selectedDates: reg.selectedDates, frozenAt: new Date().toISOString(),
    };
    await tx.update(schema.registrations).set({ status: "PENDING_PAYMENT", snapshot, totalCents: quote.totalCents, holdExpiresAt: until }).where(eq(schema.registrations.id, reg.id));
    if (lic && quote.licence.feeCents !== lic.feeCents) await tx.update(schema.licenceRecords).set({ feeCents: quote.licence.feeCents }).where(eq(schema.licenceRecords.id, lic.id));
    if (opts.paymentMode === "INSTALLMENTS") {
      await tx.insert(schema.consents).values({ householdId: reg.householdId, registrationId: reg.id, participantId: reg.participantId, kind: "installment_mandate", granted: true, textVersion: MANDATE_TEXT, ip: opts.ip ?? null });
    }
    return { full: false as const, order, quote, contact, registration: reg };
  });
  if (prepared.full) return { full: true as const, registrationId: prepared.registration.id };

  const { order, quote, contact, registration } = prepared;
  const session = await provider.createCheckout({
    orderId: order.id, registrationId: registration.id, amountCents: quote.schedule[0].amountCents,
    description: `${contact.offer.title} — ${contact.participantName}${quote.paymentMode === "INSTALLMENTS" ? ` (échéance 1/${quote.schedule.length})` : ""}`,
    customerEmail: contact.email, saveForFuture: quote.paymentMode === "INSTALLMENTS", expiresAt: order.checkoutExpiresAt!,
    successUrl: `${config.appUrl}/paiement/retour?commande=${order.id}`,
    cancelUrl: `${config.appUrl}/inscription/${registration.id}/paiement?annule=1`,
  });
  await db.update(schema.orders).set({ providerCheckoutId: session.id }).where(eq(schema.orders.id, order.id));
  return { full: false as const, url: session.url, orderId: order.id };
}

/** Liste d'attente : aucun paiement déclenché. */
export async function joinWaitlist(registrationId: string) {
  return db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId)).for("update");
    if (!reg || !["DRAFT", "PENDING_PAYMENT"].includes(reg.status)) throw new HttpError(409, "Inscription non éligible à la liste d'attente.");
    const [comp] = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, reg.id)).orderBy(asc(schema.registrationComponents.id));
    if (!comp?.groupId) throw new HttpError(409, "Aucun groupe associé.");
    await releaseSeats(tx, reg.id);
    await cancelOpenOrders(tx, reg.id);
    await tx.update(schema.registrations).set({ status: "WAITLIST", holdExpiresAt: null }).where(eq(schema.registrations.id, reg.id));
    await tx.insert(schema.waitlistEntries).values({ registrationId: reg.id, groupId: comp.groupId }).onConflictDoUpdate({ target: schema.waitlistEntries.registrationId, set: { status: "WAITING", offerExpiresAt: null } });
    return reg.id;
  });
}

/** Crée un lien de validation/paiement (placement proposé ou place libérée). Le jeton n'est stocké que haché. */
async function issuePaymentLink(tx: Tx, registrationId: string, expiresAt: Date) {
  const token = randomToken();
  await tx.update(schema.registrations).set({ paymentLinkTokenHash: sha256(token), paymentLinkExpiresAt: expiresAt }).where(eq(schema.registrations.id, registrationId));
  return `${config.appUrl}/lien/paiement/${token}`;
}

/** Propose une place libérée au premier de la liste d'attente (place réservée pendant le délai défini). */
export async function promoteWaitlist(groupId: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from groups where id = ${groupId} for update`);
    const waiting = await tx.select().from(schema.waitlistEntries)
      .where(and(eq(schema.waitlistEntries.groupId, groupId), eq(schema.waitlistEntries.status, "WAITING")))
      .orderBy(asc(schema.waitlistEntries.createdAt)).limit(5);
    for (const w of waiting) {
      const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, w.registrationId));
      const expires = new Date(Date.now() + config.waitlistOfferHours * 3600_000);
      const seat = await reserveSeats(tx, reg, "HOLD", expires);
      if (!seat.ok) {
        if (seat.reason === "FULL") return null; // toujours complet
        continue;
      }
      await tx.update(schema.waitlistEntries).set({ status: "OFFERED", offerExpiresAt: expires }).where(eq(schema.waitlistEntries.id, w.id));
      await tx.update(schema.registrations).set({ status: "PENDING_PAYMENT", holdExpiresAt: expires }).where(eq(schema.registrations.id, reg.id));
      const url = await issuePaymentLink(tx, reg.id, expires);
      const c = await registrationContact(tx, reg.id);
      await queueEmail(tx, { to: c.email, template: "spot_available", registrationId: reg.id, dedupeKey: `spot:${w.id}:${expires.getTime()}`,
        data: { participant: c.participantName, offer: c.offer.title, expires: formatInstant(expires), url } });
      return reg.id;
    }
    return null;
  });
}

/** Propositions de liste d'attente expirées : place libérée, puis proposée au suivant. */
export async function expireWaitlistOffers() {
  const expired = await db.update(schema.waitlistEntries).set({ status: "EXPIRED" })
    .where(and(eq(schema.waitlistEntries.status, "OFFERED"), sql`${schema.waitlistEntries.offerExpiresAt} < now()`)).returning();
  for (const w of expired) {
    await db.transaction(async (tx) => {
      const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, w.registrationId));
      if (reg.status === "CONFIRMED") return;
      await releaseSeats(tx, reg.id);
      await tx.update(schema.registrations).set({ status: "WAITLIST", paymentLinkTokenHash: null, paymentLinkExpiresAt: null }).where(eq(schema.registrations.id, reg.id));
    });
    await promoteWaitlist(w.groupId);
  }
  return expired.length;
}

/** Placement par la direction sportive : groupe(s) choisi(s), puis lien de validation et de paiement. */
export async function assignPlacement(registrationId: string, groupIds: string[], actorId: string) {
  return db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId)).for("update");
    if (!reg || !["TO_PLACE", "PENDING_VALIDATION", "PENDING_PAYMENT", "WAITLIST", "DRAFT"].includes(reg.status)) throw new HttpError(409, "Placement impossible dans cet état.");
    const comps = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, reg.id)).orderBy(asc(schema.registrationComponents.id));
    if (groupIds.length !== comps.length) throw new HttpError(422, "Un groupe par composante est requis.");
    const gs = await tx.select({ g: schema.groups }).from(schema.groups)
      .innerJoin(schema.groupVariants, and(eq(schema.groupVariants.groupId, schema.groups.id), eq(schema.groupVariants.variantId, reg.variantId)))
      .where(inArray(schema.groups.id, groupIds));
    for (let i = 0; i < comps.length; i++) {
      const g = gs.find((x) => x.g.id === groupIds[i])?.g;
      if (!g) throw new HttpError(422, "Groupe non rattaché à cette formule.");
      if (g.sport && g.sport !== comps[i].sport) throw new HttpError(422, `Groupe « ${g.name} » incompatible avec ${comps[i].label}.`);
      await tx.update(schema.registrationComponents).set({ groupId: g.id }).where(eq(schema.registrationComponents.id, comps[i].id));
    }
    const expires = new Date(Date.now() + config.paymentLinkDays * 86400_000);
    const [updated] = await tx.update(schema.registrations).set({ status: "PENDING_PAYMENT" }).where(eq(schema.registrations.id, reg.id)).returning();
    // Place réservée pendant la validité du lien (contrôle de capacité et de conflits)
    const seat = await reserveSeats(tx, updated, "HOLD", expires);
    if (!seat.ok) throw new HttpError(409, seat.reason === "FULL" ? "Groupe complet." : seat.detail ?? "Placement impossible.");
    await tx.update(schema.registrations).set({ holdExpiresAt: expires }).where(eq(schema.registrations.id, reg.id));
    const url = await issuePaymentLink(tx, reg.id, expires);
    const c = await registrationContact(tx, reg.id);
    const names = gs.map((x) => x.g.name).join(" + ");
    await queueEmail(tx, { to: c.email, template: "placement_proposed", registrationId: reg.id, dedupeKey: `placement:${reg.id}:${expires.getTime()}`,
      data: { participant: c.participantName, offer: c.offer.title, group: names, expires: formatInstant(expires), url } });
    await audit(tx, { actorId, action: "registration.placement", entity: "registration", entityId: reg.id, after: { groupIds } });
    return url;
  });
}

export async function registrationFromPaymentToken(token: string) {
  const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.paymentLinkTokenHash, sha256(token)));
  return reg ?? null;
}

/** Annulation par le club : places libérées, échéances futures annulées. Le remboursement reste une décision séparée. */
export async function cancelRegistration(registrationId: string, reason: string, actorId: string | null) {
  const groupIds = await db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId)).for("update");
    if (!reg || reg.status === "CANCELLED") throw new HttpError(409, "Inscription déjà annulée ou introuvable.");
    const comps = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, reg.id));
    await releaseSeats(tx, reg.id);
    await cancelOpenOrders(tx, reg.id);
    await tx.update(schema.groupMemberships).set({ active: false, endedAt: new Date() }).where(inArray(schema.groupMemberships.componentId, comps.map((c) => c.id).concat(["00000000-0000-0000-0000-000000000000"])));
    await tx.execute(sql`update installments set status = 'CANCELLED' where status in ('SCHEDULED','FAILED','REQUIRES_ACTION')
      and plan_id in (select pl.id from payment_plans pl join orders o on o.id = pl.order_id where o.registration_id = ${reg.id})`);
    await tx.update(schema.waitlistEntries).set({ status: "CANCELLED" }).where(eq(schema.waitlistEntries.registrationId, reg.id));
    await tx.update(schema.registrations).set({ status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason, paymentLinkTokenHash: null }).where(eq(schema.registrations.id, reg.id));
    const c = await registrationContact(tx, reg.id);
    await queueEmail(tx, { to: c.email, template: "cancellation", registrationId: reg.id, dedupeKey: `cancel:${reg.id}`, data: { reference: reg.reference, participant: c.participantName } });
    await audit(tx, { actorId, action: "registration.cancel", entity: "registration", entityId: reg.id, after: { reason } });
    return comps.map((x) => x.groupId).filter((g): g is string => !!g);
  });
  for (const g of new Set(groupIds)) await promoteWaitlist(g);
}

export function scheduleSummary(schedule: { seq: number; dueDate: string; amountCents: number }[]) {
  return schedule.map((s) => ({ ...s, label: s.seq === 1 ? "Aujourd'hui" : formatDate(s.dueDate) }));
}
export { todayParis };

/** Envoie (ou renvoie) un lien de validation/paiement à la famille, sans réserver de nouvelle place. */
export async function sendPaymentLink(registrationId: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId)).for("update");
    if (!reg || !["DRAFT", "PENDING_PAYMENT"].includes(reg.status)) throw new HttpError(409, "Lien de paiement impossible dans cet état.");
    const comps = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, reg.id));
    if (comps.some((c) => !c.groupId)) throw new HttpError(409, "Attribuez d'abord un groupe.");
    const expires = new Date(Date.now() + config.paymentLinkDays * 86400_000);
    const url = await issuePaymentLink(tx, reg.id, expires);
    const c = await registrationContact(tx, reg.id);
    const groups = await tx.select().from(schema.groups).where(inArray(schema.groups.id, comps.map((x) => x.groupId!)));
    await queueEmail(tx, { to: c.email, template: "placement_proposed", registrationId: reg.id, dedupeKey: `paylink:${reg.id}:${expires.getTime()}`,
      data: { participant: c.participantName, offer: c.offer.title, group: groups.map((g) => g.name).join(" + "), expires: formatInstant(expires), url } });
    await audit(tx, { actorId, action: "registration.payment_link", entity: "registration", entityId: reg.id });
    return url;
  });
}


/**
 * Paiement en ligne non activé : la famille réserve sa place et règle au club.
 * Commande figée (provider « manual »), place réservée OFFLINE_PAYMENT_DAYS jours ;
 * l'encaissement manuel enregistré par le club confirme l'inscription.
 */
export async function reserveForOfflinePayment(registrationId: string, actorId: string | null = null, notify = true) {
  const until = new Date(Date.now() + config.offlinePaymentDays * 86400_000);
  return db.transaction(async (tx) => {
    const [reg] = await tx.select().from(schema.registrations).where(eq(schema.registrations.id, registrationId)).for("update");
    if (!reg) throw new HttpError(404, "Inscription introuvable.");
    if (!["DRAFT", "PENDING_PAYMENT"].includes(reg.status)) throw new HttpError(409, "Cette inscription n'attend pas de paiement.", "NOT_PAYABLE");
    if (reg.paymentLinkExpiresAt && reg.paymentLinkExpiresAt < new Date()) throw new HttpError(410, "Le lien a expiré. Contactez le club.", "LINK_EXPIRED");
    const [offer] = await tx.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
    const [variant] = await tx.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
    const [participant] = await tx.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
    const [lic] = await tx.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, reg.id));
    const quote = await computeQuote(tx, { offer, variant, birthDate: participant.birthDate, dayCount: reg.selectedDates.length, optionCodes: reg.optionCodes,
      licenceDeclaration: lic?.declaration ?? null, licenceWanted: (lic?.feeCents ?? 0) > 0, paymentMode: "SINGLE" });
    const [wl] = await tx.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.registrationId, reg.id));
    const hold = wl?.status === "OFFERED" && wl.offerExpiresAt && wl.offerExpiresAt < until ? wl.offerExpiresAt : until;
    const seat = await reserveSeats(tx, reg, "HOLD", hold);
    if (!seat.ok) {
      if (seat.reason === "FULL") return { full: true as const };
      throw new HttpError(409, seat.detail ?? "Aucune séance programmée pour ce groupe.", seat.reason);
    }
    await cancelOpenOrders(tx, reg.id);
    const [order] = await tx.insert(schema.orders).values({
      number: await formatted(tx, "CMD", new Date().getFullYear()), registrationId: reg.id, householdId: reg.householdId,
      totalCents: quote.totalCents, paymentMode: "SINGLE", status: "open", provider: "manual", checkoutExpiresAt: hold,
    }).returning();
    await tx.insert(schema.orderItems).values(quote.items.map((i) => ({ orderId: order.id, ...i })));
    const contact = await registrationContact(tx, reg.id);
    await tx.update(schema.registrations).set({
      status: "PENDING_PAYMENT", totalCents: quote.totalCents, holdExpiresAt: hold,
      snapshot: { quote, participantName: contact.participantName, offerTitle: offer.title, contactEmail: contact.email,
        offer: { id: offer.id, title: offer.title, kind: offer.kind, termsText: offer.termsText, cancellationPolicy: offer.cancellationPolicy },
        variant: { id: variant.id, label: variant.label, unit: variant.unit }, frozenAt: new Date().toISOString(), offline: true },
    }).where(eq(schema.registrations.id, reg.id));
    if (lic && quote.licence.feeCents !== lic.feeCents) await tx.update(schema.licenceRecords).set({ feeCents: quote.licence.feeCents }).where(eq(schema.licenceRecords.id, lic.id));
    if (notify) await queueEmail(tx, { to: contact.email, template: "offline_reserved", registrationId: reg.id, dedupeKey: `offline:${order.id}`,
      data: { participant: contact.participantName, offer: offer.title, reference: reg.reference, total: (quote.totalCents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" }),
        instructions: config.offlinePaymentInstructions, expires: formatInstant(hold), url: `${config.appUrl}/espace/inscriptions/${reg.id}` } });
    if (notify && config.clubContactEmail) {
      await queueEmail(tx, { to: config.clubContactEmail, template: "staff_alert", dedupeKey: `offline-staff:${order.id}`,
        data: { title: `Nouvelle réservation à régler au club — ${reg.reference}`, body: `${contact.participantName} — ${offer.title} — ${variant.label}`, url: `${config.appUrl}/admin/inscriptions/${reg.id}` } });
    }
    if (actorId) await audit(tx, { actorId, action: "order.manual_prepare", entity: "registration", entityId: reg.id, after: { total: quote.totalCents } });
    return { full: false as const, orderId: order.id };
  });
}

/**
 * Encaissement au comptoir, devant le client : prépare la commande si besoin (place réservée),
 * enregistre le paiement (CB au terminal du club, espèces, chèque, virement) et confirme l'inscription.
 */
export async function collectAtDesk(opts: { registrationId: string; amountCents?: number | null; method: "CARD" | "CASH" | "CHEQUE" | "TRANSFER"; proofNote?: string | null; actorId: string; installmentId?: string | null }) {
  const { applyPaymentSucceeded, recomputeFinancialStatus } = await import("./payments/ledger");
  if ((opts.method === "CHEQUE" || opts.method === "TRANSFER") && !opts.proofNote?.trim()) throw new HttpError(422, "Indiquez le n° de chèque ou la référence du virement.");
  const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, opts.registrationId));
  if (!reg) throw new HttpError(404, "Inscription introuvable.");
  if (reg.status === "CANCELLED") throw new HttpError(409, "Inscription annulée.");
  if (reg.status === "TO_PLACE") throw new HttpError(409, "Attribuez d'abord un groupe (placement).");
  let [order] = await db.select().from(schema.orders)
    .where(and(eq(schema.orders.registrationId, reg.id), inArray(schema.orders.status, ["open", "committed"]))).orderBy(sql`created_at desc`).limit(1);
  if (!order) {
    const r = await reserveForOfflinePayment(reg.id, opts.actorId, false); // client au comptoir : pas d'email de réservation
    if (r.full) throw new HttpError(409, "Groupe complet : aucune place disponible.");
    [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, r.orderId));
  }
  const due = (await db.transaction((tx) => recomputeFinancialStatus(tx, reg.id))).due;
  const amount = opts.amountCents ?? due;
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(422, due === 0 ? "Rien à encaisser : l'inscription est déjà réglée." : "Montant invalide.");
  const label = { CARD: "CB terminal du club", CASH: "Espèces", CHEQUE: "Chèque", TRANSFER: "Virement" }[opts.method];
  const res = await applyPaymentSucceeded({
    provider: "manual", providerRef: null, orderId: order.id, installmentId: opts.installmentId ?? null, amountCents: amount, method: opts.method,
    recordedById: opts.actorId, proofNote: [label, opts.proofNote?.trim()].filter(Boolean).join(" — "),
  });
  await audit(db, { actorId: opts.actorId, action: "payment.desk", entity: "registration", entityId: reg.id, after: { amount, method: opts.method } });
  return res;
}
