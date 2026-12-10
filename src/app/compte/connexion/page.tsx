import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/ui";
import { authenticate, clientIp, createSession, normalizeEmail, setSessionCookie, logout } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const metadata = { title: "Connexion" };

async function login(formData: FormData) {
  "use server";
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const password = String(formData.get("password") ?? "");
  const suite = String(formData.get("suite") ?? "/espace");
  const safe = suite.startsWith("/") && !suite.startsWith("//") ? suite : "/espace";
  const ip = await clientIp();
  if (!(await rateLimit(`pwd:${ip}`, 20, 900)) || !(await rateLimit(`pwd:${email}`, 8, 900))) redirect(`/compte/connexion?erreur=limite&suite=${encodeURIComponent(safe)}`);
  const user = await authenticate(email, password);
  if (!user) redirect(`/compte/connexion?erreur=identifiants&suite=${encodeURIComponent(safe)}`);
  await logout();
  const staff = !!user.staffRole;
  const { token } = await createSession(user.id, { staff });
  await setSessionCookie(token, staff);
  redirect(staff && safe.startsWith("/admin") ? "/admin/mfa" : safe);
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const suite = sp.suite && sp.suite.startsWith("/") ? sp.suite : "/espace";
  return (
    <div className="max-w-md mx-auto space-y-5">
      <h1 className="font-heading text-3xl font-bold">Se connecter</h1>
      {sp.erreur === "identifiants" && <Notice tone="error" title="Email ou mot de passe incorrect." />}
      {sp.erreur === "limite" && <Notice tone="error" title="Trop de tentatives. Réessayez dans 15 minutes." />}
      {sp.ok === "mdp" && <Notice tone="success" title="Mot de passe enregistré. Vous pouvez vous connecter." />}
      <form action={login} className="card space-y-4">
        <input type="hidden" name="suite" value={suite} />
        <div><label htmlFor="email" className="label">Adresse email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
        <div><label htmlFor="password" className="label">Mot de passe</label><input id="password" name="password" type="password" required autoComplete="current-password" className="input" /></div>
        <button className="btn-primary w-full">Se connecter</button>
        <p className="text-sm text-center"><Link href="/compte/mot-de-passe-oublie" className="underline">Mot de passe oublié ?</Link></p>
      </form>
      <div className="card text-center space-y-2">
        <p className="font-semibold">Pas encore de compte ?</p>
        <p className="hint">Votre compte se crée automatiquement lors de votre première inscription. Vous pouvez aussi le créer maintenant.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/" className="btn-primary btn-sm">Voir les offres</Link>
          <Link href="/compte/inscription" className="btn-secondary btn-sm">Créer un compte</Link>
        </div>
      </div>
    </div>
  );
}
