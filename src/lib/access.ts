import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { accessibleHouseholdIds, type SessionContext } from "./auth-core";

/**
 * Accès famille : toute lecture passe par le foyer de la ressource. Modifier un identifiant
 * dans l'URL ou la requête ne donne jamais accès au dossier d'une autre famille.
 */
export async function registrationForViewer(ctx: SessionContext | null, registrationId: string) {
  const ids = await accessibleHouseholdIds(ctx);
  if (ids.length === 0 || !/^[0-9a-f-]{36}$/i.test(registrationId)) return null;
  const [reg] = await db.select().from(schema.registrations)
    .where(and(eq(schema.registrations.id, registrationId), inArray(schema.registrations.householdId, ids)));
  return reg ?? null;
}

export async function paymentForViewer(ctx: SessionContext | null, paymentId: string) {
  const ids = await accessibleHouseholdIds(ctx);
  if (ids.length === 0 || !/^[0-9a-f-]{36}$/i.test(paymentId)) return null;
  const rows = await db.select({ p: schema.payments, o: schema.orders }).from(schema.payments)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.payments.orderId))
    .where(and(eq(schema.payments.id, paymentId), inArray(schema.orders.householdId, ids)));
  return rows[0] ?? null;
}

export async function participantForViewer(ctx: SessionContext | null, participantId: string) {
  const ids = await accessibleHouseholdIds(ctx);
  if (ids.length === 0 || !/^[0-9a-f-]{36}$/i.test(participantId)) return null;
  const [p] = await db.select().from(schema.participants).where(and(eq(schema.participants.id, participantId), inArray(schema.participants.householdId, ids)));
  return p ?? null;
}
