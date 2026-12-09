import { and, eq, gt, isNull, isNotNull } from "drizzle-orm";
import { db, schema, type DbOrTx } from "@/db";
import { randomToken, sha256 } from "./crypto";

export const SESSION_DAYS = 30;
export const STAFF_SESSION_HOURS = 12;
export const LOGIN_TOKEN_MINUTES = 30;

export type StaffRole = "ADMIN" | "REGISTRAR" | "COACH" | "FINANCE_READ";
export type SessionContext = {
  sessionId: string;
  user: typeof schema.users.$inferSelect;
  csrfToken: string;
  mfaVerified: boolean;
  scopeHouseholdId: string | null;
};

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export async function findOrCreateUser(tx: DbOrTx, email: string) {
  const e = normalizeEmail(email);
  const [existing] = await tx.select().from(schema.users).where(eq(schema.users.email, e));
  if (existing) return existing;
  const [u] = await tx.insert(schema.users).values({ email: e }).onConflictDoNothing().returning();
  if (u) return u;
  const [again] = await tx.select().from(schema.users).where(eq(schema.users.email, e));
  return again;
}

/** Crée un jeton de connexion à usage unique ; seul le hash est stocké. */
export async function createLoginToken(email: string, redirectTo?: string) {
  const token = randomToken();
  await db.insert(schema.loginTokens).values({
    email: normalizeEmail(email),
    tokenHash: sha256(token),
    redirect: redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : null,
    expiresAt: new Date(Date.now() + LOGIN_TOKEN_MINUTES * 60_000),
  });
  return token;
}

/** Consomme un jeton : vérifie l'adresse, valide les rattachements foyer de cette adresse. */
export async function consumeLoginToken(token: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.loginTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(schema.loginTokens.tokenHash, sha256(token)), isNull(schema.loginTokens.usedAt), gt(schema.loginTokens.expiresAt, new Date())))
      .returning();
    if (!row) return null;
    const user = await findOrCreateUser(tx, row.email);
    if (user.disabledAt) return null;
    await tx.update(schema.users).set({ emailVerifiedAt: user.emailVerifiedAt ?? new Date() }).where(eq(schema.users.id, user.id));
    await tx
      .update(schema.householdMemberships)
      .set({ verifiedAt: new Date() })
      .where(and(eq(schema.householdMemberships.userId, user.id), isNull(schema.householdMemberships.verifiedAt)));
    return { user, redirect: row.redirect };
  });
}

export async function createSession(userId: string, opts: { scopeHouseholdId?: string | null; staff?: boolean } = {}) {
  const token = randomToken();
  const hours = opts.staff ? STAFF_SESSION_HOURS : SESSION_DAYS * 24;
  const [s] = await db
    .insert(schema.authSessions)
    .values({
      tokenHash: sha256(token),
      userId,
      csrfToken: randomToken(18),
      scopeHouseholdId: opts.scopeHouseholdId ?? null,
      expiresAt: new Date(Date.now() + hours * 3600_000),
    })
    .returning();
  return { token, session: s };
}

export async function getSessionByToken(token: string | undefined): Promise<SessionContext | null> {
  if (!token) return null;
  const rows = await db
    .select({ s: schema.authSessions, u: schema.users })
    .from(schema.authSessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.authSessions.userId))
    .where(and(eq(schema.authSessions.tokenHash, sha256(token)), gt(schema.authSessions.expiresAt, new Date())));
  const r = rows[0];
  if (!r || r.u.disabledAt) return null;
  return { sessionId: r.s.id, user: r.u, csrfToken: r.s.csrfToken, mfaVerified: !!r.s.mfaVerifiedAt, scopeHouseholdId: r.s.scopeHouseholdId };
}

/** Foyers accessibles : rattachements vérifiés, ou le seul foyer d'une session invitée. */
export async function accessibleHouseholdIds(ctx: SessionContext | null): Promise<string[]> {
  if (!ctx) return [];
  if (ctx.scopeHouseholdId) return [ctx.scopeHouseholdId];
  const rows = await db
    .select({ id: schema.householdMemberships.householdId })
    .from(schema.householdMemberships)
    .where(and(eq(schema.householdMemberships.userId, ctx.user.id), isNotNull(schema.householdMemberships.verifiedAt)));
  return rows.map((r) => r.id);
}

