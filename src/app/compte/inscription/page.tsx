import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { Notice } from "@/components/ui";
import { assertSameOrigin, clientIp, createAccount, createSession, setSessionCookie } from "@/lib/auth";
import { HttpError } from "@/lib/errors";
import { queueEmail } from "@/lib/email";
import { config } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";

export const metadata = { title: "Créer un compte" };

async function signup(formData: FormData) {
  "use server";
  await assertSameOrigin().catch(() => redirect("/compte/inscription?erreur=Origine+refusée"));
  if (!(await rateLimit(`signup:${await clientIp()}`, 10, 3600))) redirect("/compte/inscription?erreur=Trop+de+tentatives");
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!/^\S+@\S+\.\S+$/.test(email)) redirect("/compte/inscription?erreur=Email+invalide");
  if (password !== String(formData.get("password2") ?? "")) redirect("/compte/inscription?erreur=Les+deux+mots+de+passe+sont+différents");
  let userId = "";
  try {
    const u = await createAccount(db, email, password, { firstName: String(formData.get("firstName") ?? "").trim() || undefined, lastName: String(formData.get("lastName") ?? "").trim() || undefined });
    userId = u.id;
  } catch (e) {
    if (e instanceof HttpError) redirect(`/compte/inscription?erreur=${encodeURIComponent(e.message)}`);
    throw e;
  }
  await queueEmail(db, { to: email, template: "welcome", dedupeKey: `welcome:${userId}`, data: { url: `${config.appUrl}/compte/connexion` } });
  const { token } = await createSession(userId);
  await setSessionCookie(token);
  redirect("/?bienvenue=1");
}

export default async function Signup({ searchParams }: { searchParams: Promise<{ erreur?: string }> }) {
  const { erreur } = await searchParams;
  return (
    <div className="max-w-md mx-auto space-y-5">
      <h1 className="font-heading text-3xl font-bold">Créer un compte</h1>
      {erreur && <Notice tone="error" title={erreur} />}
      <form action={signup} className="card space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div><label htmlFor="firstName" className="label">Prénom</label><input id="firstName" name="firstName" autoComplete="given-name" className="input" /></div>
          <div><label htmlFor="lastName" className="label">Nom</label><input id="lastName" name="lastName" autoComplete="family-name" className="input" /></div>
        </div>
        <div><label htmlFor="email" className="label">Adresse email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
        <div><label htmlFor="password" className="label">Mot de passe</label><input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" className="input" aria-describedby="pwd-hint" /><p id="pwd-hint" className="hint mt-1">8 caractères minimum, avec au moins une lettre et un chiffre.</p></div>
        <div><label htmlFor="password2" className="label">Confirmer le mot de passe</label><input id="password2" name="password2" type="password" required minLength={8} autoComplete="new-password" className="input" /></div>
        <button className="btn-primary w-full">Créer mon compte</button>
        <p className="text-sm text-center">Déjà un compte ? <Link href="/compte/connexion" className="underline">Se connecter</Link></p>
      </form>
    </div>
  );
}
