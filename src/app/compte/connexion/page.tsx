import { redirect } from "next/navigation";
import { Notice } from "@/components/ui";
import { clientIp, createLoginToken, normalizeEmail } from "@/lib/auth";
import { db } from "@/db";
import { queueEmail } from "@/lib/email";
import { config } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { runDueJobs } from "@/lib/jobs";
import { registerTasks } from "@/lib/tasks";

export const metadata = { title: "Connexion" };

async function sendLink(formData: FormData) {
  "use server";
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const suite = String(formData.get("suite") ?? "/espace");
  if (!/^\S+@\S+\.\S+$/.test(email)) redirect("/compte/connexion?erreur=email");
  const ip = await clientIp();
  if ((await rateLimit(`login:${ip}`, 10, 900)) && (await rateLimit(`login:${email}`, 5, 900))) {
    const token = await createLoginToken(email, suite);
    await queueEmail(db, { to: email, template: "login_link", dedupeKey: `login:${token.slice(0, 16)}`, data: { url: `${config.appUrl}/compte/verifier?jeton=${token}` } });
    registerTasks();
    await runDueJobs(5);
  }
  // Même réponse que l'adresse soit connue ou non (pas d'énumération des comptes)
  redirect("/compte/connexion?envoye=1");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <div className="max-w-md mx-auto space-y-5">
      <h1 className="font-heading text-3xl font-bold">Accéder à mon espace</h1>
      {sp.envoye ? (
        <Notice tone="success" title="Vérifiez votre boîte de réception">
          Si cette adresse est associée à un dossier, un lien de connexion valable 30 minutes vient d&apos;être envoyé. Pensez à vérifier les indésirables.
          {!config.isProd && config.emailProvider === "outbox" && <span className="block mt-2 hint">Mode test : l&apos;email n&apos;est pas envoyé, il est visible dans la console du serveur et dans Administration › Emails.</span>}
        </Notice>
      ) : (
        <form action={sendLink} className="card space-y-4">
          {sp.erreur && <p role="alert" className="error-text">✕ Adresse email invalide.</p>}
          {sp.expire && <Notice tone="warning" title="Lien expiré ou déjà utilisé">Demandez un nouveau lien ci-dessous.</Notice>}
          <p className="hint">Pas de mot de passe : recevez un lien de connexion sécurisé à l&apos;adresse utilisée lors de l&apos;inscription.</p>
          <input type="hidden" name="suite" value={sp.suite && sp.suite.startsWith("/") ? sp.suite : "/espace"} />
          <div><label htmlFor="email" className="label">Adresse email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
          <button className="btn-primary w-full">Recevoir mon lien</button>
        </form>
      )}
    </div>
  );
}
