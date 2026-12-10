import { redirect } from "next/navigation";
import { db } from "@/db";
import { Notice } from "@/components/ui";
import { clientIp, createLoginToken, normalizeEmail } from "@/lib/auth";
import { queueEmail } from "@/lib/email";
import { config } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { registerTasks } from "@/lib/tasks";
import { runDueJobs } from "@/lib/jobs";

export const metadata = { title: "Mot de passe oublié" };

async function send(formData: FormData) {
  "use server";
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  if (/^\S+@\S+\.\S+$/.test(email) && (await rateLimit(`reset:${await clientIp()}`, 10, 900)) && (await rateLimit(`reset:${email}`, 4, 900))) {
    const token = await createLoginToken(email, String(formData.get("suite") ?? "") || undefined, "reset", 60);
    await queueEmail(db, { to: email, template: "password_reset", dedupeKey: `reset:${token.slice(0, 16)}`, data: { url: `${config.appUrl}/compte/reinitialiser?jeton=${token}` } });
    registerTasks();
    await runDueJobs(5);
  }
  redirect("/compte/mot-de-passe-oublie?envoye=1"); // même réponse que l'adresse soit connue ou non
}

export default async function Forgot({ searchParams }: { searchParams: Promise<{ envoye?: string; suite?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="max-w-md mx-auto space-y-5">
      <h1 className="font-heading text-3xl font-bold">Mot de passe oublié</h1>
      {sp.envoye ? (
        <Notice tone="success" title="Vérifiez votre boîte de réception">Si un compte ou un dossier existe avec cette adresse, un lien (valable 1 heure) vient d&apos;être envoyé. Pensez aux indésirables.</Notice>
      ) : (
        <form action={send} className="card space-y-4">
          <p className="hint">Saisissez l&apos;adresse utilisée lors de l&apos;inscription. Vous recevrez un lien pour choisir un mot de passe (aussi pour une première connexion).</p>
          <input type="hidden" name="suite" value={sp.suite && sp.suite.startsWith("/") ? sp.suite : ""} />
          <div><label htmlFor="email" className="label">Adresse email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
          <button className="btn-primary w-full">Recevoir le lien</button>
        </form>
      )}
    </div>
  );
}
