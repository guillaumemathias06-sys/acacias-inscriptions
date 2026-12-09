import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { schema, type DbOrTx, type Tx } from "@/db";
import { todayParis } from "./dates";
import { HttpError } from "./errors";

type Registration = typeof schema.registrations.$inferSelect;

/** Séances concernées par une inscription (toutes ses composantes). */
export async function sessionsForRegistration(tx: DbOrTx, reg: Registration, fromDate = todayParis()) {
  const comps = await tx.select().from(schema.registrationComponents).where(eq(schema.registrationComponents.registrationId, reg.id));
  const groupIds = [...new Set(comps.map((c) => c.groupId).filter((g): g is string => !!g))];
  if (groupIds.length === 0) return [];
  const [variant] = await tx.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
  const conds = [inArray(schema.activitySessions.groupId, groupIds), eq(schema.activitySessions.cancelled, false)];
  if (variant.unit === "DAY") {
    if (reg.selectedDates.length === 0) return [];
    conds.push(inArray(schema.activitySessions.date, reg.selectedDates));
  } else if (variant.unit !== "WEEK") {
    conds.push(sql`${schema.activitySessions.date} >= ${fromDate}`);
  }
  return tx.select().from(schema.activitySessions).where(and(...conds));
}

export type SeatResult = { ok: true } | { ok: false; reason: "FULL" | "CONFLICT" | "NO_SESSIONS"; detail?: string };

/**
 * Réserve (HOLD) ou confirme (CONFIRMED) les places d'une inscription sur chaque séance.
 * Verrouille les lignes de séance (FOR UPDATE, ordre stable) : deux achats concurrents
 * de la dernière place sont sérialisés, une seule place est attribuée.
 */
export async function reserveSeats(
  tx: Tx,
  reg: Registration,
  status: "HOLD" | "CONFIRMED",
  expiresAt: Date | null,
): Promise<SeatResult> {
  const sessions = await sessionsForRegistration(tx, reg);
  if (sessions.length === 0) return { ok: false, reason: "NO_SESSIONS" };
  const ids = sessions.map((s) => s.id).sort();
  const locked = await tx.execute<{ id: string; capacity_max: number | null }>(sql`
    select s.id, g.capacity_max from activity_sessions s join groups g on g.id = s.group_id
    where s.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    order by s.id for update of s`);
  const used = await tx.execute<{ session_id: string; n: number }>(sql`
    select session_id, count(*)::int as n from seat_reservations
    where session_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
      and registration_id <> ${reg.id}
      and (status = 'CONFIRMED' or (status = 'HOLD' and expires_at > now()))
    group by session_id`);
  const usedMap = new Map(used.rows.map((r) => [r.session_id, Number(r.n)]));
  for (const s of locked.rows) {
    if (s.capacity_max === null) throw new HttpError(409, "Capacité du groupe non configurée.");
    if ((usedMap.get(s.id) ?? 0) >= s.capacity_max) return { ok: false, reason: "FULL" };
  }
  // Conflit horaire avec une autre inscription active du même participant
  const conflict = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n
    from activity_sessions mine
    join activity_sessions other on other.date = mine.date and other.id <> mine.id
      and other.starts_at < mine.ends_at and mine.starts_at < other.ends_at
    join seat_reservations r on r.session_id = other.id and r.participant_id = ${reg.participantId}
      and r.registration_id <> ${reg.id}
      and (r.status = 'CONFIRMED' or (r.status = 'HOLD' and r.expires_at > now()))
    where mine.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  if (Number(conflict.rows[0].n) > 0) return { ok: false, reason: "CONFLICT", detail: "Conflit horaire avec une autre inscription de ce participant." };
  // Conflit interne (ex. Duo : tennis et padel sur le même créneau)
  const internal = sessions.some((a) => sessions.some((b) => a.id !== b.id && a.date === b.date && a.startsAt < b.endsAt && b.startsAt < a.endsAt));
  if (internal) return { ok: false, reason: "CONFLICT", detail: "Les créneaux choisis se chevauchent." };

  await tx.update(schema.seatReservations).set({ status: "RELEASED" })
    .where(and(eq(schema.seatReservations.registrationId, reg.id), ne(schema.seatReservations.status, "RELEASED")));
  await tx.insert(schema.seatReservations).values(
    ids.map((sessionId) => ({ sessionId, registrationId: reg.id, participantId: reg.participantId, status, expiresAt: status === "HOLD" ? expiresAt : null })),
  );
  return { ok: true };
}

export async function releaseSeats(tx: DbOrTx, registrationId: string) {
  await tx.update(schema.seatReservations).set({ status: "RELEASED" })
    .where(and(eq(schema.seatReservations.registrationId, registrationId), ne(schema.seatReservations.status, "RELEASED")));
}

/** Libère les réservations temporaires expirées. Retourne les groupes concernés (liste d'attente). */
export async function expireHolds(tx: DbOrTx) {
  const rows = await tx.update(schema.seatReservations).set({ status: "RELEASED" })
    .where(and(eq(schema.seatReservations.status, "HOLD"), lt(schema.seatReservations.expiresAt, new Date())))
    .returning({ sessionId: schema.seatReservations.sessionId });
  await tx.update(schema.orders).set({ status: "expired" })
    .where(and(eq(schema.orders.status, "open"), lt(schema.orders.checkoutExpiresAt, new Date())));
  if (rows.length === 0) return [];
  const g = await tx.selectDistinct({ groupId: schema.activitySessions.groupId }).from(schema.activitySessions)
    .where(inArray(schema.activitySessions.id, [...new Set(rows.map((r) => r.sessionId))]));
  return g.map((x) => x.groupId);
}
