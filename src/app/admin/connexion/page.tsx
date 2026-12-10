import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { Notice } from "@/components/ui";
import { authenticate, clientIp, createSession, logout, normalizeEmail, setSessionCookie } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

async function login(formData: FormData) {
  "use server";
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const ip = await clientIp();
  if (!(await rateLimit(`admin-pwd:${ip}`, 15, 900)) || !(await rateLimit(`admin-pwd:${email}`, 6, 900))) redirect("/admin/connexion?erreur=limite");
  const user = await authenticate(email, String(formData.get("password") ?? ""));
  if (!user?.staffRole) redirect("/admin/connexion?erreur=identifiants");
  await logout();
  const { token } = await createSession(user.id, { staff: true });
  await setSessionCookie(token, true);
  redirect("/admin/mfa");
}

export default async function AdminLogin({ searchParams }: { searchParams: Promise<{ erreur?: string }> }) {
  const { erreur } = await searchParams;
  return (
    <div className="max-w-md mx-auto space-y-5">
      <div className="text-center"><Logo size={96} /><h1 className="font-heading text-3xl font-bold mt-2">Administration</h1></div>
      {erreur === "identifiants" && <Notice tone="error" title="Email ou mot de passe incorrect." />}
      {erreur === "limite" && <Notice tone="error" title="Trop de tentatives. Réessayez dans 15 minutes." />}
      <form action={login} className="card space-y-4">
        <div><label htmlFor="email" className="label">Email</label><input id="email" name="email" type="email" required className="input" autoComplete="email" /></div>
        <div><label htmlFor="password" className="label">Mot de passe</label><input id="password" name="password" type="password" required className="input" autoComplete="current-password" /></div>
        <button className="btn-primary w-full">Se connecter</button>
        <p className="text-sm text-center"><Link className="underline" href="/compte/mot-de-passe-oublie?suite=/admin/mfa">Première connexion ou mot de passe oublié</Link></p>
        <p className="hint">Puis code de votre application d&apos;authentification (double vérification de l&apos;équipe).</p>
      </form>
    </div>
  );
}
