import { redirect } from "next/navigation";
/** Double vérification désactivée : ancienne adresse redirigée vers l'administration. */
export default function Mfa() {
  redirect("/admin");
}
