import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Logo } from "@/components/Logo";
import { Notice } from "@/components/ui";
import { clientIp, createLoginToken, normalizeEmail } from "@/lib/auth";
import { queueEmail } from "@/lib/email";
import { config } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { registerTasks } from "@/lib/tasks";
import { runDueJobs } from "@/lib/jobs";

async function send(formData: FormData) {
  "use server";
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const ip = await clientIp();
  if ((await rateLimit(`admin-login:${ip}`, 10, 900)) && (await rateLimit(`admin-login:${email}`, 5, 900))) {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    if (u?.staffRole && !u.disabledAt) {
      const token = await createLoginToken(email, "/admin/mfa");
      await queueEmail(db, { to: email, template: "login_link", dedupeKey: `admin-login:${token.slice(0, 16)}`, data: { url: `${config.appUrl}/compte/verifier?jeton=${token}` } });
      registerTasks(); await runDueJobs(5);
    }
  }
  redirect("/admin/connexion?envoye=1");
}

export default async function AdminLogin({ searchParams }: { searchParams: Promise<{ envoye?: string }> }) {
  const { envoye } = await searchParams;
  return (
    <div className="max-w-md mx-auto space-y-5">
      <div className="text-center"><Logo size={96} /><h1 className="font-heading text-3xl font-bold mt-2">Administration</h1></div>
      {envoye ? <Notice tone="success" title="Lien envoyé si le compte existe">Le lien (valable 30 min) mène à la vérification en deux étapes.</Notice> : (
        <form action={send} className="card space-y-4">
          <div><label htmlFor="email" className="label">Email professionnel</label><input id="email" name="email" type="email" required className="input" autoComplete="email" /></div>
          <button className="btn-primary w-full">Recevoir le lien de connexion</button>
          <p className="hint">Connexion par lien + code d&apos;application d&apos;authentification (TOTP) obligatoire.</p>
        </form>
      )}
    </div>
  );
}
