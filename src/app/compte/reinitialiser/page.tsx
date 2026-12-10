import { redirect } from "next/navigation";
import { Notice } from "@/components/ui";
import { consumeResetToken, createSession, resetTokenIsValid, setSessionCookie } from "@/lib/auth";
import { HttpError } from "@/lib/errors";

export const metadata = { title: "Nouveau mot de passe", robots: { index: false } };

async function save(formData: FormData) {
  "use server";
  const jeton = String(formData.get("jeton") ?? "");
  const password = String(formData.get("password") ?? "");
  if (password !== String(formData.get("password2") ?? "")) redirect(`/compte/reinitialiser?jeton=${encodeURIComponent(jeton)}&erreur=${encodeURIComponent("Les deux mots de passe sont différents.")}`);
  let res: Awaited<ReturnType<typeof consumeResetToken>> = null;
  try {
    res = await consumeResetToken(jeton, password);
  } catch (e) {
    if (e instanceof HttpError) redirect(`/compte/reinitialiser?jeton=${encodeURIComponent(jeton)}&erreur=${encodeURIComponent(e.message)}`);
    throw e;
  }
  if (!res) redirect("/compte/mot-de-passe-oublie?expire=1");
  const staff = !!res.user.staffRole;
  const { token } = await createSession(res.user.id, { staff });
  await setSessionCookie(token, staff);
  redirect(staff ? (res.user.staffRole === "COACH" ? "/admin/groupes" : "/admin") : res.redirect ?? "/espace");
}

export default async function Reset({ searchParams }: { searchParams: Promise<{ jeton?: string; erreur?: string }> }) {
  const { jeton, erreur } = await searchParams;
  const valid = jeton ? await resetTokenIsValid(jeton) : null;
  if (!valid) return <div className="max-w-md mx-auto"><Notice tone="warning" title="Lien expiré ou déjà utilisé"><a className="underline" href="/compte/mot-de-passe-oublie">Demander un nouveau lien</a></Notice></div>;
  return (
    <form action={save} className="max-w-md mx-auto card space-y-4">
      <h1 className="font-heading text-2xl font-bold">Choisir un mot de passe</h1>
      <p className="hint">Compte : {valid.email}</p>
      {erreur && <Notice tone="error" title={erreur} />}
      <input type="hidden" name="jeton" value={jeton} />
      <div><label htmlFor="password" className="label">Nouveau mot de passe</label><input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" className="input" aria-describedby="pwd-hint" /><p id="pwd-hint" className="hint mt-1">8 caractères minimum, avec au moins une lettre et un chiffre.</p></div>
      <div><label htmlFor="password2" className="label">Confirmer</label><input id="password2" name="password2" type="password" required minLength={8} autoComplete="new-password" className="input" /></div>
      <button className="btn-primary w-full">Enregistrer et me connecter</button>
    </form>
  );
}
