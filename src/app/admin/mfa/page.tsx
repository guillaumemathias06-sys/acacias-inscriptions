import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice } from "@/components/ui";
import { checkUserTotp, getSession, markMfaVerified } from "@/lib/auth";
import { decrypt, encrypt, generateTotpSecret, totpUri, verifyTotp } from "@/lib/crypto";
import { rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";

async function verify(formData: FormData) {
  "use server";
  const ctx = await getSession();
  if (!ctx?.user.staffRole) redirect("/admin/connexion");
  if (!(await rateLimit(`mfa:${ctx.user.id}`, 8, 900))) redirect("/admin/mfa?erreur=limite");
  const code = String(formData.get("code") ?? "");
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, ctx.user.id));
  if (!u.totpSecretEnc) redirect("/admin/mfa");
  const ok = u.totpEnabledAt ? checkUserTotp(u, code) : verifyTotp(decrypt(u.totpSecretEnc), code);
  if (!ok) redirect("/admin/mfa?erreur=code");
  if (!u.totpEnabledAt) await db.update(schema.users).set({ totpEnabledAt: new Date() }).where(eq(schema.users.id, u.id));
  await markMfaVerified(ctx.sessionId);
  await audit(db, { actorId: u.id, action: "staff.login", entity: "user", entityId: u.id });
  redirect(u.staffRole === "COACH" ? "/admin/groupes" : "/admin");
}

export default async function Mfa({ searchParams }: { searchParams: Promise<{ erreur?: string }> }) {
  const { erreur } = await searchParams;
  const ctx = await getSession();
  if (!ctx?.user.staffRole || ctx.scopeHouseholdId) redirect("/admin/connexion");
  let [u] = await db.select().from(schema.users).where(eq(schema.users.id, ctx.user.id));
  let qr: string | null = null; let secret: string | null = null;
  if (!u.totpEnabledAt) {
    if (!u.totpSecretEnc) {
      [u] = await db.update(schema.users).set({ totpSecretEnc: encrypt(generateTotpSecret()) }).where(eq(schema.users.id, u.id)).returning();
    }
    secret = decrypt(u.totpSecretEnc!);
    qr = await QRCode.toString(totpUri(secret, u.email), { type: "svg", margin: 1, width: 200 });
  }
  return (
    <form action={verify} className="max-w-md mx-auto card space-y-4">
      <h1 className="font-heading text-2xl font-bold">Vérification en deux étapes</h1>
      {erreur && <Notice tone="error" title={erreur === "limite" ? "Trop de tentatives, patientez 15 minutes." : "Code incorrect."} />}
      {qr && (
        <>
          <p>Première connexion : scannez ce QR code avec une application d&apos;authentification (ex. application d&apos;authentification de votre téléphone).</p>
          <div className="mx-auto w-[200px]" role="img" aria-label="QR code de configuration" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="hint break-all">Clé manuelle : <code>{secret}</code></p>
        </>
      )}
      <div><label htmlFor="code" className="label">Code à 6 chiffres</label><input id="code" name="code" inputMode="numeric" pattern="[0-9 ]{6,7}" autoComplete="one-time-code" required className="input text-center tracking-widest text-xl" /></div>
      <button className="btn-primary w-full">Valider</button>
    </form>
  );
}
