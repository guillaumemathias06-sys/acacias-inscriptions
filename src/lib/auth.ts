import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { sha256, decrypt, verifyTotp } from "./crypto";
import { config } from "./env";
import { HttpError } from "./errors";

export const SESSION_COOKIE = "acacias_session";
export * from "./auth-core";
import { STAFF_SESSION_HOURS, SESSION_DAYS, getSessionByToken, accessibleHouseholdIds, type SessionContext, type StaffRole } from "./auth-core";

export async function setSessionCookie(token: string, staff = false) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: "lax",
    path: "/",
    maxAge: (staff ? STAFF_SESSION_HOURS : SESSION_DAYS * 24) * 3600,
  });
}

export async function getSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return getSessionByToken(token);
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(schema.authSessions).where(eq(schema.authSessions.tokenHash, sha256(token)));
  jar.delete(SESSION_COOKIE);
}

export async function canAccessHousehold(ctx: SessionContext | null, householdId: string) {
  return (await accessibleHouseholdIds(ctx)).includes(householdId);
}

// ── Personnel ──
export function hasRole(ctx: SessionContext | null, roles: StaffRole[]) {
  return !!ctx?.user.staffRole && roles.includes(ctx.user.staffRole as StaffRole);
}

/** À appeler dans chaque page / action d'administration (contrôle côté serveur). */
export async function requireStaff(roles: StaffRole[] = ["ADMIN", "REGISTRAR", "COACH", "FINANCE_READ"]) {
  const ctx = await getSession();
  if (!ctx || !ctx.user.staffRole || ctx.scopeHouseholdId) redirect("/admin/connexion");
  if (!ctx.mfaVerified) redirect("/admin/connexion");
  if (!hasRole(ctx, roles)) redirect("/admin?interdit=1");
  return ctx;
}

export async function markMfaVerified(sessionId: string) {
  await db.update(schema.authSessions).set({ mfaVerifiedAt: new Date() }).where(eq(schema.authSessions.id, sessionId));
}

export function checkUserTotp(user: typeof schema.users.$inferSelect, code: string) {
  if (!user.totpSecretEnc) return false;
  return verifyTotp(decrypt(user.totpSecretEnc), code);
}

export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim();
}

/** Protection CSRF des routes API JSON : même origine + jeton de session. */
export async function assertSameOrigin() {
  const h = await headers();
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!origin || !host || new URL(origin).host !== host) throw new HttpError(403, "Origine refusée");
}

export { HttpError } from "./errors";
