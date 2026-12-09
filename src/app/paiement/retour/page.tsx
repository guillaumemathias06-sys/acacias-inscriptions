import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paiement en cours de vérification" };

/** Page de retour : n'est JAMAIS une preuve de paiement. Le statut vient du serveur (webhook vérifié). */
export default async function ReturnPage({ searchParams }: { searchParams: Promise<{ commande?: string }> }) {
  const { commande } = await searchParams;
  const [order] = commande && /^[0-9a-f-]{36}$/.test(commande) ? await db.select().from(schema.orders).where(eq(schema.orders.id, commande)) : [];
  const reg = order ? await registrationForViewer(await getSession(), order.registrationId) : null;
  if (!order || !reg) return <Notice tone="info" title="Merci">Le statut de votre paiement est visible dans votre espace famille.</Notice>;
  const confirmed = order.status === "committed";
  return (
    <div className="max-w-2xl space-y-5">
      {!confirmed && <meta httpEquiv="refresh" content="4" />}
      <h1 className="font-heading text-3xl font-bold">{confirmed ? "Paiement reçu" : "Vérification du paiement…"}</h1>
      {confirmed ? (
        <Notice tone="success" title={reg.status === "CONFIRMED" ? "Inscription confirmée" : "Paiement enregistré"}>
          {reg.status === "CONFIRMED" ? "Un email de confirmation et un reçu vous ont été envoyés." : "Le club finalise votre dossier et revient vers vous."}
        </Notice>
      ) : (
        <Notice tone="info" title="Nous attendons la confirmation du prestataire de paiement">
          Cette page se met à jour automatiquement. Vous pouvez aussi la fermer : la confirmation arrivera par email et dans votre espace.
        </Notice>
      )}
      <div className="flex flex-wrap gap-3">
        <Link href={`/espace/inscriptions/${reg.id}`} className="btn-primary">Voir mon dossier</Link>
        <Link href="/" className="btn-secondary">Inscrire une autre personne</Link>
      </div>
    </div>
  );
}
