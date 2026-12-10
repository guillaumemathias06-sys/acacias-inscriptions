import { and, eq, gt, isNull, isNotNull } from "drizzle-orm";
import { db, schema, type DbOrTx } from "@/db";
import crypto from "node:crypto";
import { randomToken, sha256 } from "./crypto";
import { HttpError } from "./errors";

export const SESSION_DAYS = 30;
export const STAFF_SESSION_HOURS = 12;
export const LOGIN_TOKEN_MINUTES = 60;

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

// ── Mots de passe (scrypt, sel aléatoire, comparaison à temps constant) ──
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize("NFKC"), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function verifyPassword(password: string, stored: string | null | undefined) {
  const parts = (stored ?? DUMMY_HASH).split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(password.normalize("NFKC"), Buffer.from(salt, "base64"), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(got, expected) && !!stored;
}
const DUMMY_HASH = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64");

/** Règle : 8 caractères minimum, au moins une lettre et un chiffre. Retourne un message d'erreur ou null. */
export function passwordProblem(password: string) {
  if (password.length < 8) return "Le mot de passe doit contenir au moins 8 caractères.";
  if (password.length > 200) return "Mot de passe trop long.";
  if (!/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password)) return "Le mot de passe doit contenir au moins une lettre et un chiffre.";
  return null;
}

/**
 * Crée un compte famille pendant la première inscription. Si l'adresse a déjà un compte,
 * on refuse : il faut se connecter (connaître un email ne donne jamais accès à un compte existant).
 */
export async function createAccount(tx: DbOrTx, email: string, password: string, names: { firstName?: string; lastName?: string; phone?: string } = {}) {
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(422, problem, "WEAK_PASSWORD");
  const e = normalizeEmail(email);
  const [existing] = await tx.select().from(schema.users).where(eq(schema.users.email, e));
  if (existing) {
    throw new HttpError(409, existing.passwordHash
      ? "Un compte existe déjà avec cet email : connectez-vous pour continuer (vos informations seront pré-remplies)."
      : "Cet email est déjà connu du club : utilisez « Mot de passe oublié » pour créer votre mot de passe, puis connectez-vous.", "ACCOUNT_EXISTS");
  }
  const [u] = await tx.insert(schema.users).values({ email: e, passwordHash: hashPassword(password), passwordSetAt: new Date(),
    firstName: names.firstName ?? null, lastName: names.lastName ?? null, phone: names.phone ?? null }).returning();
  return u;
}

/** Vérifie email + mot de passe. Retourne l'utilisateur ou null (message générique côté interface). */
export async function authenticate(email: string, password: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, normalizeEmail(email)));
  const ok = verifyPassword(password, u?.passwordHash);
  if (!u || !ok || u.disabledAt) return null;
  return u;
}

/** Jeton à usage unique (lien « mot de passe oublié » / première connexion admin) ; seul le hash est stocké. */
export async function createLoginToken(email: string, redirectTo?: string, purpose: "reset" | "login" = "reset", minutes = 60) {
  const token = randomToken();
  await db.insert(schema.loginTokens).values({
    email: normalizeEmail(email),
    tokenHash: sha256(token),
    purpose,
    redirect: redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : null,
    expiresAt: new Date(Date.now() + minutes * 60_000),
  });
  return token;
}

export async function resetTokenIsValid(token: string) {
  const [row] = await db.select().from(schema.loginTokens)
    .where(and(eq(schema.loginTokens.tokenHash, sha256(token)), isNull(schema.loginTokens.usedAt), gt(schema.loginTokens.expiresAt, new Date())));
  return row ?? null;
}

/**
 * Consomme un lien « mot de passe oublié » et enregistre le nouveau mot de passe.
 * L'adresse est alors prouvée : les rattachements foyer de cette adresse sont validés.
 */
export async function consumeResetToken(token: string, newPassword: string) {
  const problem = passwordProblem(newPassword);
  if (problem) throw new HttpError(422, problem, "WEAK_PASSWORD");
  return db.transaction(async (tx) => {
    const [row] = await tx.update(schema.loginTokens).set({ usedAt: new Date() })
      .where(and(eq(schema.loginTokens.tokenHash, sha256(token)), isNull(schema.loginTokens.usedAt), gt(schema.loginTokens.expiresAt, new Date())))
      .returning();
    if (!row) return null;
    const user = await findOrCreateUser(tx, row.email);
    if (user.disabledAt) return null;
    await tx.update(schema.users).set({ passwordHash: hashPassword(newPassword), passwordSetAt: new Date(), emailVerifiedAt: user.emailVerifiedAt ?? new Date() })
      .where(eq(schema.users.id, user.id));
    await tx.update(schema.householdMemberships).set({ verifiedAt: new Date() })
      .where(and(eq(schema.householdMemberships.userId, user.id), isNull(schema.householdMemberships.verifiedAt)));
    // Toute session ouverte avant le changement de mot de passe est fermée
    await tx.delete(schema.authSessions).where(eq(schema.authSessions.userId, user.id));
    return { user, redirect: row.redirect };
  });
}

export async function changePassword(userId: string, current: string, next: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u || !verifyPassword(current, u.passwordHash)) throw new HttpError(422, "Mot de passe actuel incorrect.");
  const problem = passwordProblem(next);
  if (problem) throw new HttpError(422, problem, "WEAK_PASSWORD");
  await db.update(schema.users).set({ passwordHash: hashPassword(next), passwordSetAt: new Date() }).where(eq(schema.users.id, userId));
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
      // Équipe : connexion par mot de passe seul (double vérification désactivée à la demande du club)
      mfaVerifiedAt: opts.staff ? new Date() : null,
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

