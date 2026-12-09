import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demande envoyée" };

export default async function RequestSent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reg = await registrationForViewer(await getSession(), id);
  if (!reg) return <Notice tone="info" title="Demande enregistrée">Connectez-vous à votre espace pour la suivre.</Notice>;
  const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="font-heading text-3xl font-bold">Demande envoyée</h1>
      <Notice tone="success" title={`Référence ${reg.reference}`}>
        Votre demande pour « {offer.title} » est enregistrée. La direction sportive vous proposera un groupe ; vous recevrez alors par email un lien pour valider et régler. Aucun paiement n&apos;a été demandé.
      </Notice>
      <div className="flex flex-wrap gap-3">
        <Link href={`/offres/${offer.slug}`} className="btn-secondary">Inscrire un autre enfant</Link>
        <Link href={`/espace/inscriptions/${reg.id}`} className="btn-primary">Suivre ma demande</Link>
      </div>
    </div>
  );
}
