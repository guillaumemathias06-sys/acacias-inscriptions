// Tennis Club Les Acacias — schéma de données (Drizzle ORM / PostgreSQL)
// Montants : entiers en centimes (EUR). Instants : timestamptz (UTC).
// Dates civiles (naissance, séances) : type `date`, sans conversion horaire.
import { sql } from "drizzle-orm";
import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, date, jsonb,
  uniqueIndex, index, primaryKey,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const day = (name: string) => date(name, { mode: "string" }); // "YYYY-MM-DD"

// ───────────── Enums ─────────────
export const staffRole = pgEnum("staff_role", ["ADMIN", "REGISTRAR", "COACH", "FINANCE_READ"]);
export const seasonStatus = pgEnum("season_status", ["DRAFT", "ACTIVE", "CLOSED"]);
export const sport = pgEnum("sport", ["TENNIS", "PADEL", "DUO", "MULTI"]);
export const audience = pgEnum("audience", ["CHILD", "ADULT", "MIXED"]);
export const offerKind = pgEnum("offer_kind", ["SCHOOL", "CAMP", "KIDS_CLUB", "OTHER"]);
export const offerStatus = pgEnum("offer_status", ["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"]);
export const placementMode = pgEnum("placement_mode", ["DIRECT", "REQUEST", "INTEREST"]);
export const licenceRequirement = pgEnum("licence_requirement", ["UNSET", "REQUIRED", "OPTIONAL", "NOT_APPLICABLE"]);
export const priceUnit = pgEnum("price_unit", ["SEASON", "WEEK", "DAY", "MONTH", "HOUR", "ONCE"]);
export const registrationStatus = pgEnum("registration_status", [
  "DRAFT", "TO_PLACE", "PENDING_VALIDATION", "PENDING_PAYMENT", "CONFIRMED", "WAITLIST", "CANCELLED",
]);
export const financialStatus = pgEnum("financial_status", [
  "UNPAID", "PARTIALLY_PAID", "PAID", "OVERDUE", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED",
]);
export const registrationSource = pgEnum("registration_source", [
  "GENERAL_LINK", "QR", "CAMPAIGN", "CLUB", "LEGACY_IMPORT", "UNKNOWN",
]);
export const seatStatus = pgEnum("seat_status", ["HOLD", "CONFIRMED", "RELEASED"]);
export const licenceDeclaration = pgEnum("licence_declaration", ["HAS_LICENCE", "NO_LICENCE", "UNKNOWN"]);
export const licenceStatus = pgEnum("licence_status", ["TO_VERIFY", "VALID", "TO_RENEW", "TO_CREATE", "NOT_APPLICABLE"]);
export const waitlistStatus = pgEnum("waitlist_status", ["WAITING", "OFFERED", "ACCEPTED", "EXPIRED", "CANCELLED"]);
export const paymentMode = pgEnum("payment_mode", ["SINGLE", "INSTALLMENTS"]);
export const itemCategory = pgEnum("item_category", ["SCHOOL", "CAMP", "KIDS_CLUB", "LICENCE", "OPTION", "FEE", "OTHER"]);
export const installmentStatus = pgEnum("installment_status", [
  "SCHEDULED", "PROCESSING", "PAID", "FAILED", "REQUIRES_ACTION", "CANCELLED",
]);
export const paymentMethod = pgEnum("payment_method", ["CARD", "SEPA_DEBIT", "CHEQUE", "TRANSFER", "CASH", "SIMULATION"]);
export const paymentStatus = pgEnum("payment_status", ["PENDING", "SUCCEEDED", "FAILED", "DISPUTED"]);
export const attendanceStatus = pgEnum("attendance_status", ["PRESENT", "ABSENT", "EXCUSED"]);

// ───────────── Comptes, familles, personnes ─────────────
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  emailVerifiedAt: ts("email_verified_at"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  phone: text("phone"),
  staffRole: staffRole("staff_role"),
  passwordHash: text("password_hash"), // scrypt (sel + paramètres inclus)
  passwordSetAt: ts("password_set_at"),
  totpSecretEnc: text("totp_secret_enc"),
  totpEnabledAt: ts("totp_enabled_at"),
  disabledAt: ts("disabled_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const loginTokens = pgTable("login_tokens", {
  id: id(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  purpose: text("purpose").notNull().default("login"), // login | reset
  redirect: text("redirect"),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: createdAt(),
}, (t) => [index("login_tokens_email_idx").on(t.email, t.createdAt)]);

export const authSessions = pgTable("auth_sessions", {
  id: id(),
  tokenHash: text("token_hash").notNull().unique(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  csrfToken: text("csrf_token").notNull(),
  // Session « invité » : limitée au foyer créé lors de l'inscription (adresse non vérifiée)
  scopeHouseholdId: uuid("scope_household_id"),
  mfaVerifiedAt: ts("mfa_verified_at"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

export const rateLimitHits = pgTable("rate_limit_hits", {
  id: id(),
  key: text("key").notNull(),
  createdAt: createdAt(),
}, (t) => [index("rate_limit_key_idx").on(t.key, t.createdAt)]);

export const households = pgTable("households", {
  id: id(),
  label: text("label"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const householdMemberships = pgTable("household_memberships", {
  id: id(),
  householdId: uuid("household_id").notNull().references(() => households.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("owner"),
  // Lien vérifié : posé par une adresse vérifiée (lien magique) ou validé par le club.
  verifiedAt: ts("verified_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("household_user_uq").on(t.householdId, t.userId)]);

export const participants = pgTable("participants", {
  id: id(),
  householdId: uuid("household_id").notNull().references(() => households.id),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  birthDate: day("birth_date").notNull(),
  email: text("email"),
  phone: text("phone"),
  street: text("street"),
  street2: text("street2"),
  postalCode: text("postal_code"),
  city: text("city"),
  country: text("country"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("participants_household_idx").on(t.householdId),
  index("participants_identity_idx").on(t.lastName, t.firstName, t.birthDate),
]);

export const guardianships = pgTable("guardianships", {
  id: id(),
  participantId: uuid("participant_id").notNull().references(() => participants.id, { onDelete: "cascade" }),
  householdId: uuid("household_id").notNull().references(() => households.id),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  relationship: text("relationship").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  street: text("street"),
  street2: text("street2"),
  postalCode: text("postal_code"),
  city: text("city"),
  country: text("country"),
  isPrimary: boolean("is_primary").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ───────────── Catalogue ─────────────
export const seasons = pgTable("seasons", {
  id: id(),
  name: text("name").notNull().unique(),
  startDate: day("start_date"),
  endDate: day("end_date"),
  ageReferenceDate: day("age_reference_date"),
  excludedDates: text("excluded_dates").array().notNull().default(sql`'{}'::text[]`),
  status: seasonStatus("status").notNull().default("DRAFT"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const offers = pgTable("offers", {
  id: id(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  sport: sport("sport").notNull(),
  audience: audience("audience").notNull(),
  kind: offerKind("kind").notNull(),
  // Rubrique du catalogue : tennis | stages | padel (null = déduite du type et du sport)
  category: text("category"),
  status: offerStatus("status").notNull().default("DRAFT"),
  inInitialScope: boolean("in_initial_scope").notNull().default(true),
  seasonId: uuid("season_id").references(() => seasons.id),
  summary: text("summary"),
  description: text("description"),
  includes: text("includes"),
  levels: text("levels").array().notNull().default(sql`'{}'::text[]`),
  minBirthYear: integer("min_birth_year"),
  maxBirthYear: integer("max_birth_year"),
  minAge: integer("min_age"),
  maxAge: integer("max_age"),
  ageReferenceDate: day("age_reference_date"),
  placementMode: placementMode("placement_mode").notNull().default("REQUEST"),
  licenceRequirement: licenceRequirement("licence_requirement").notNull().default("UNSET"),
  licenceSport: text("licence_sport"),
  allowInstallments: boolean("allow_installments").notNull().default(false),
  minParticipants: integer("min_participants"),
  announcedSessions: integer("announced_sessions"),
  termsText: text("terms_text"),
  cancellationPolicy: text("cancellation_policy"),
  memberDiscountNote: text("member_discount_note"),
  photoUrl: text("photo_url"),
  sourceUrl: text("source_url"),
  sourceNote: text("source_note"),
  sourceCapturedAt: day("source_captured_at"),
  archivedNote: text("archived_note"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type Component = { sport: "TENNIS" | "PADEL" | "MULTI"; label: string; minutes?: number };

export const offerVariants = pgTable("offer_variants", {
  id: id(),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  label: text("label").notNull(),
  format: text("format"),
  unit: priceUnit("unit").notNull().default("SEASON"),
  components: jsonb("components").$type<Component[]>().notNull().default([]),
  displayPriceNote: text("display_price_note"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const priceVersions = pgTable("price_versions", {
  id: id(),
  variantId: uuid("variant_id").notNull().references(() => offerVariants.id),
  amountCents: integer("amount_cents"), // null = « à renseigner »
  validFrom: ts("valid_from").notNull().defaultNow(),
  source: text("source"),
  createdById: uuid("created_by_id"),
  createdAt: createdAt(),
}, (t) => [index("price_versions_variant_idx").on(t.variantId, t.validFrom)]);

export const offerOptions = pgTable("offer_options", {
  id: id(),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  code: text("code").notNull(),
  label: text("label").notNull(),
  unit: priceUnit("unit").notNull(),
  priceCents: integer("price_cents"),
  // Tarif journalier explicite : jamais déduit par prorata d'un prix hebdomadaire
  dayPriceCents: integer("day_price_cents"),
  eligibleForDay: boolean("eligible_for_day").notNull().default(false),
  // Formules concernées (vide = toutes). Ex. repas 3 jours réservé aux semaines de Noël.
  variantIds: text("variant_ids").array().notNull().default(sql`'{}'::text[]`),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("offer_option_code_uq").on(t.offerId, t.code)]);

export const paymentPlanOptions = pgTable("payment_plan_options", {
  id: id(),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  label: text("label").notNull(),
  installmentCount: integer("installment_count").notNull(),
  // Échéances 2..n (la 1re est réglée à la commande). Longueur = installmentCount - 1.
  laterDueDates: text("later_due_dates").array().notNull().default(sql`'{}'::text[]`),
  feeCents: integer("fee_cents").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const licenceRates = pgTable("licence_rates", {
  id: id(),
  seasonId: uuid("season_id").references(() => seasons.id),
  sport: text("sport").notNull(), // tennis | padel
  label: text("label").notNull(),
  minAge: integer("min_age"),
  maxAge: integer("max_age"),
  amountCents: integer("amount_cents"),
  ageRuleNote: text("age_rule_note"),
  validated: boolean("validated").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const groups = pgTable("groups", {
  id: id(),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  name: text("name").notNull(),
  // Sport de la composante servie par ce groupe (Duo : un groupe tennis + un groupe padel)
  sport: sport("sport"),
  level: text("level"),
  weekday: integer("weekday"), // 1 = lundi … 7 = dimanche
  startTime: text("start_time"), // « 17:00 », heure de Paris
  endTime: text("end_time"),
  location: text("location"),
  coachId: uuid("coach_id").references(() => users.id),
  capacityMin: integer("capacity_min"),
  capacityMax: integer("capacity_max"),
  periodLabel: text("period_label"),
  open: boolean("open").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// Un groupe peut être vendu via plusieurs variantes (ex. semaine ET journée) : même stock.
export const groupVariants = pgTable("group_variants", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  variantId: uuid("variant_id").notNull().references(() => offerVariants.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.groupId, t.variantId] })]);

export const activitySessions = pgTable("activity_sessions", {
  id: id(),
  groupId: uuid("group_id").notNull().references(() => groups.id),
  date: day("date").notNull(),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  cancelled: boolean("cancelled").notNull().default(false),
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("activity_session_uq").on(t.groupId, t.date, t.startsAt),
  index("activity_session_date_idx").on(t.date),
]);

// ───────────── Inscriptions ─────────────
export const campaigns = pgTable("campaigns", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  offerId: uuid("offer_id").references(() => offers.id),
  channel: text("channel"),
  createdAt: createdAt(),
});

export const registrations = pgTable("registrations", {
  id: id(),
  reference: text("reference").notNull().unique(),
  householdId: uuid("household_id").notNull().references(() => households.id),
  participantId: uuid("participant_id").notNull().references(() => participants.id),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  variantId: uuid("variant_id").notNull().references(() => offerVariants.id),
  periodKey: text("period_key").notNull(),
  status: registrationStatus("status").notNull().default("DRAFT"),
  financialStatus: financialStatus("financial_status").notNull().default("UNPAID"),
  snapshot: jsonb("snapshot"),
  totalCents: integer("total_cents"),
  declaredLevel: text("declared_level"),
  playtomicLevel: text("playtomic_level"),
  availability: text("availability"),
  selectedDates: text("selected_dates").array().notNull().default(sql`'{}'::text[]`),
  optionCodes: text("option_codes").array().notNull().default(sql`'{}'::text[]`),
  notes: text("notes"),
  source: registrationSource("source").notNull().default("UNKNOWN"),
  campaignId: uuid("campaign_id").references(() => campaigns.id),
  holdExpiresAt: ts("hold_expires_at"),
  paymentLinkTokenHash: text("payment_link_token_hash").unique(),
  paymentLinkExpiresAt: ts("payment_link_expires_at"),
  createdByUserId: uuid("created_by_user_id"),
  confirmedAt: ts("confirmed_at"),
  cancelledAt: ts("cancelled_at"),
  cancelReason: text("cancel_reason"),
  exceptionNote: text("exception_note"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("registrations_household_idx").on(t.householdId),
  index("registrations_offer_status_idx").on(t.offerId, t.status),
  // Anti-doublon participant / variante / période (hors annulées)
  uniqueIndex("registrations_no_duplicate_uq")
    .on(t.participantId, t.variantId, t.periodKey)
    .where(sql`status <> 'CANCELLED'`),
]);

export const registrationComponents = pgTable("registration_components", {
  id: id(),
  registrationId: uuid("registration_id").notNull().references(() => registrations.id, { onDelete: "cascade" }),
  sport: sport("sport").notNull(),
  label: text("label").notNull(),
  minutes: integer("minutes"),
  groupId: uuid("group_id").references(() => groups.id),
});

export const groupMemberships = pgTable("group_memberships", {
  id: id(),
  groupId: uuid("group_id").notNull().references(() => groups.id),
  componentId: uuid("component_id").notNull().references(() => registrationComponents.id, { onDelete: "cascade" }),
  participantId: uuid("participant_id").notNull().references(() => participants.id),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  endedAt: ts("ended_at"),
}, (t) => [index("group_memberships_group_idx").on(t.groupId, t.active)]);

// Une place = un participant sur une séance datée. Semaine et journée consomment
// le même stock (capacité du groupe) sur chaque date concernée.
export const seatReservations = pgTable("seat_reservations", {
  id: id(),
  sessionId: uuid("session_id").notNull().references(() => activitySessions.id),
  registrationId: uuid("registration_id").notNull().references(() => registrations.id, { onDelete: "cascade" }),
  participantId: uuid("participant_id").notNull().references(() => participants.id),
  status: seatStatus("status").notNull().default("HOLD"),
  expiresAt: ts("expires_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("seat_session_status_idx").on(t.sessionId, t.status),
  index("seat_registration_idx").on(t.registrationId),
  // Un participant ne peut occuper deux places actives sur la même séance
  uniqueIndex("seat_participant_session_uq").on(t.sessionId, t.participantId).where(sql`status <> 'RELEASED'`),
]);

export const licenceRecords = pgTable("licence_records", {
  id: id(),
  participantId: uuid("participant_id").notNull().references(() => participants.id),
  registrationId: uuid("registration_id").references(() => registrations.id),
  seasonLabel: text("season_label"),
  sport: text("sport").notNull(),
  declaration: licenceDeclaration("declaration").notNull(),
  number: text("number"),
  licenceType: text("licence_type"),
  status: licenceStatus("status").notNull().default("TO_VERIFY"),
  // Supplément : null = en attente de validation par le club avant facturation
  feeCents: integer("fee_cents"),
  feeBilled: boolean("fee_billed").notNull().default(false),
  verifiedById: uuid("verified_by_id"),
  verifiedAt: ts("verified_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const waitlistEntries = pgTable("waitlist_entries", {
  id: id(),
  registrationId: uuid("registration_id").notNull().unique().references(() => registrations.id, { onDelete: "cascade" }),
  groupId: uuid("group_id").notNull().references(() => groups.id),
  status: waitlistStatus("status").notNull().default("WAITING"),
  offerExpiresAt: ts("offer_expires_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("waitlist_group_idx").on(t.groupId, t.status, t.createdAt)]);

export const cancellationRequests = pgTable("cancellation_requests", {
  id: id(),
  registrationId: uuid("registration_id").notNull().references(() => registrations.id),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("open"), // open | accepted | refused
  decisionNote: text("decision_note"),
  decidedById: uuid("decided_by_id"),
  createdAt: createdAt(),
  decidedAt: ts("decided_at"),
});

export const interestRequests = pgTable("interest_requests", {
  id: id(),
  offerId: uuid("offer_id").notNull().references(() => offers.id),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  message: text("message"),
  createdAt: createdAt(),
});

// ───────────── Commandes et paiements ─────────────
export const orders = pgTable("orders", {
  id: id(),
  number: text("number").notNull().unique(),
  registrationId: uuid("registration_id").notNull().references(() => registrations.id),
  householdId: uuid("household_id").notNull().references(() => households.id),
  totalCents: integer("total_cents").notNull(),
  currency: text("currency").notNull().default("eur"),
  paymentMode: paymentMode("payment_mode").notNull(),
  status: text("status").notNull().default("open"), // open | committed | expired | cancelled
  provider: text("provider").notNull(), // stripe | simulation | manual
  providerCheckoutId: text("provider_checkout_id").unique(),
  checkoutExpiresAt: ts("checkout_expires_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("orders_registration_idx").on(t.registrationId)]);

export const orderItems = pgTable("order_items", {
  id: id(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  category: itemCategory("category").notNull(),
  label: text("label").notNull(),
  unitCents: integer("unit_cents").notNull(),
  quantity: integer("quantity").notNull().default(1),
  amountCents: integer("amount_cents").notNull(),
});

export const paymentPlans = pgTable("payment_plans", {
  id: id(),
  orderId: uuid("order_id").notNull().unique().references(() => orders.id),
  installmentCount: integer("installment_count").notNull(),
  providerCustomerId: text("provider_customer_id"),
  providerPaymentMethodId: text("provider_payment_method_id"),
  mandateText: text("mandate_text").notNull(),
  mandateAcceptedAt: ts("mandate_accepted_at").notNull(),
  createdAt: createdAt(),
});

export const installments = pgTable("installments", {
  id: id(),
  planId: uuid("plan_id").notNull().references(() => paymentPlans.id),
  seq: integer("seq").notNull(),
  dueDate: day("due_date").notNull(),
  amountCents: integer("amount_cents").notNull(),
  status: installmentStatus("status").notNull().default("SCHEDULED"),
  attemptCount: integer("attempt_count").notNull().default(0),
  lastError: text("last_error"),
  providerPaymentIntentId: text("provider_payment_intent_id").unique(),
  regularizationTokenHash: text("regularization_token_hash").unique(),
  paidAt: ts("paid_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("installment_seq_uq").on(t.planId, t.seq)]);

export const payments = pgTable("payments", {
  id: id(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  installmentId: uuid("installment_id").references(() => installments.id),
  method: paymentMethod("method").notNull(),
  provider: text("provider").notNull(),
  providerRef: text("provider_ref").unique(), // idempotence (payment_intent)
  amountCents: integer("amount_cents").notNull(),
  status: paymentStatus("status").notNull(),
  receivedAt: ts("received_at").notNull(),
  receiptNumber: text("receipt_number").unique(),
  recordedById: uuid("recorded_by_id"),
  proofNote: text("proof_note"),
  createdAt: createdAt(),
});

export const paymentAllocations = pgTable("payment_allocations", {
  id: id(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id),
  registrationId: uuid("registration_id").notNull().references(() => registrations.id),
  orderItemId: uuid("order_item_id").references(() => orderItems.id),
  amountCents: integer("amount_cents").notNull(),
});

export const refunds = pgTable("refunds", {
  id: id(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id),
  amountCents: integer("amount_cents").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull(), // pending | succeeded | failed
  providerRef: text("provider_ref").unique(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  creditNoteNumber: text("credit_note_number").unique(),
  createdById: uuid("created_by_id"),
  createdAt: createdAt(),
});

export const numberSequences = pgTable("number_sequences", {
  key: text("key").primaryKey(),
  value: integer("value").notNull().default(0),
});

// ───────────── Suivi, consentements, intégrations ─────────────
export const attendance = pgTable("attendance", {
  id: id(),
  sessionId: uuid("session_id").notNull().references(() => activitySessions.id),
  participantId: uuid("participant_id").notNull().references(() => participants.id),
  status: attendanceStatus("status").notNull(),
  recordedById: uuid("recorded_by_id"),
  recordedAt: ts("recorded_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("attendance_uq").on(t.sessionId, t.participantId)]);

export const consents = pgTable("consents", {
  id: id(),
  householdId: uuid("household_id").references(() => households.id),
  registrationId: uuid("registration_id").references(() => registrations.id),
  participantId: uuid("participant_id"),
  kind: text("kind").notNull(), // terms | guardian_attestation | privacy_notice | marketing | image_rights | installment_mandate
  granted: boolean("granted").notNull(),
  textVersion: text("text_version").notNull(),
  at: ts("at").notNull().defaultNow(),
  ip: text("ip"),
}, (t) => [index("consents_registration_idx").on(t.registrationId)]);

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  actorId: uuid("actor_id").references(() => users.id),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ip: text("ip"),
  at: ts("at").notNull().defaultNow(),
}, (t) => [index("audit_entity_idx").on(t.entity, t.entityId), index("audit_at_idx").on(t.at)]);

export const integrationEvents = pgTable("integration_events", {
  id: id(),
  provider: text("provider").notNull(),
  externalId: text("external_id").notNull(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("received"), // received | processed | ignored | failed
  error: text("error"),
  receivedAt: ts("received_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
}, (t) => [uniqueIndex("integration_event_uq").on(t.provider, t.externalId)]);

export const externalReferences = pgTable("external_references", {
  id: id(),
  system: text("system").notNull(), // playtomic
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  externalId: text("external_id").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("external_ref_uq").on(t.system, t.entityType, t.externalId)]);

export const emailMessages = pgTable("email_messages", {
  id: id(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  to: text("to").notNull(),
  template: text("template").notNull(),
  subject: text("subject").notNull(),
  html: text("html").notNull(),
  text: text("text").notNull(),
  status: text("status").notNull().default("queued"), // queued | sent | failed | suppressed_test
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  providerId: text("provider_id"),
  registrationId: uuid("registration_id"),
  createdAt: createdAt(),
  sentAt: ts("sent_at"),
}, (t) => [index("email_status_idx").on(t.status, t.createdAt)]);

export const jobs = pgTable("jobs", {
  id: id(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull().default({}),
  dedupeKey: text("dedupe_key").unique(),
  runAt: ts("run_at").notNull().defaultNow(),
  status: text("status").notNull().default("pending"), // pending | running | done | failed
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  lastError: text("last_error"),
  lockedAt: ts("locked_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("jobs_status_run_idx").on(t.status, t.runAt)]);

export const legacyRequests = pgTable("legacy_requests", {
  id: id(),
  sourceRowId: text("source_row_id").unique(),
  parentEmail: text("parent_email").notNull(),
  parentPhone: text("parent_phone"),
  childName: text("child_name"),
  childAge: text("child_age"),
  formula: text("formula"),
  holidays: text("holidays"),
  meals: text("meals"),
  weeks: text("weeks"),
  raw: jsonb("raw").notNull(),
  status: text("status").notNull().default("to_review"), // to_review | contacted | converted | duplicate | ignored
  convertedRegistrationId: uuid("converted_registration_id"),
  importedAt: ts("imported_at").notNull().defaultNow(),
});
