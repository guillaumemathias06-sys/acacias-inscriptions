import { redirect } from "next/navigation";
import { consumeLoginToken, createSession, setSessionCookie, logout } from "@/lib/auth";

export const metadata = { title: "Connexion", robots: { index: false } };

async function confirm(formData: FormData) {
  "use server";
  const res = await consumeLoginToken(String(formData.get("jeton") ?? ""));
  if (!res) redirect("/compte/connexion?expire=1");
  await logout();
  const staff = !!res.user.staffRole;
  const { token } = await createSession(res.user.id, { staff });
  await setSessionCookie(token, staff);
  redirect(res.redirect ?? "/espace");
}

/** Confirmation par bouton : un scanner de liens qui ouvre l'URL ne consomme pas le jeton. */
export default async function Verify({ searchParams }: { searchParams: Promise<{ jeton?: string }> }) {
  const { jeton } = await searchParams;
  return (
    <form action={confirm} className="max-w-md mx-auto card space-y-4 text-center">
      <h1 className="font-heading text-2xl font-bold">Connexion à votre espace</h1>
      <input type="hidden" name="jeton" value={jeton ?? ""} />
      <button className="btn-primary w-full">Me connecter</button>
    </form>
  );
}
