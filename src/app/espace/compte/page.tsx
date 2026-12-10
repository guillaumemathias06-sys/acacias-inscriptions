import { redirect } from "next/navigation";
import { Notice, PageTitle } from "@/components/ui";
import { changePassword, getSession } from "@/lib/auth";
import { HttpError } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mon compte" };

async function update(formData: FormData) {
  "use server";
  const ctx = await getSession();
  if (!ctx || ctx.scopeHouseholdId) redirect("/compte/connexion");
  const next = String(formData.get("next") ?? "");
  if (next !== String(formData.get("next2") ?? "")) redirect("/espace/compte?erreur=Les+deux+mots+de+passe+sont+différents");
  try { await changePassword(ctx.user.id, String(formData.get("current") ?? ""), next); }
  catch (e) { if (e instanceof HttpError) redirect(`/espace/compte?erreur=${encodeURIComponent(e.message)}`); throw e; }
  redirect("/espace/compte?ok=1");
}

export default async function Account({ searchParams }: { searchParams: Promise<{ ok?: string; erreur?: string }> }) {
  const ctx = await getSession();
  if (!ctx || ctx.scopeHouseholdId) redirect("/compte/connexion?suite=/espace/compte");
  const sp = await searchParams;
  return (
    <div className="max-w-md space-y-5">
      <PageTitle sub={ctx.user.email}>Mon compte</PageTitle>
      {sp.ok && <Notice tone="success" title="Mot de passe modifié." />}
      {sp.erreur && <Notice tone="error" title={sp.erreur} />}
      <form action={update} className="card space-y-4">
        <h2 className="font-heading text-xl font-bold">Changer de mot de passe</h2>
        <div><label htmlFor="current" className="label">Mot de passe actuel</label><input id="current" name="current" type="password" required autoComplete="current-password" className="input" /></div>
        <div><label htmlFor="next" className="label">Nouveau mot de passe</label><input id="next" name="next" type="password" required minLength={8} autoComplete="new-password" className="input" /></div>
        <div><label htmlFor="next2" className="label">Confirmer</label><input id="next2" name="next2" type="password" required minLength={8} autoComplete="new-password" className="input" /></div>
        <button className="btn-primary">Enregistrer</button>
      </form>
    </div>
  );
}
