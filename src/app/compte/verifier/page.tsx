import { redirect } from "next/navigation";
/** Ancien lien de connexion : redirigé vers le choix du mot de passe. */
export default async function Legacy({ searchParams }: { searchParams: Promise<{ jeton?: string }> }) {
  const { jeton } = await searchParams;
  redirect(jeton ? `/compte/reinitialiser?jeton=${encodeURIComponent(jeton)}` : "/compte/connexion");
}
