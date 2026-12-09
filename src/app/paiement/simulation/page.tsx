import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice } from "@/components/ui";
import { config } from "@/lib/env";
import { formatEuros } from "@/lib/money";
import { randomToken } from "@/lib/crypto";
import { completeSimulatedCheckout } from "@/lib/payments/simulate";
import { getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Simulation de paiement", robots: { index: false } };

async function simulate(formData: FormData) {
  "use server";
  if (!config.allowSimulation) notFound();
  const orderId = String(formData.get("order"));
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!order || !(await registrationForViewer(await getSession(), order.registrationId))) notFound();
  const outcome = String(formData.get("outcome"));
  if (outcome === "cancel") redirect(`/inscription/${order.registrationId}/paiement?annule=1`);
  await completeSimulatedCheckout({ orderId, installmentId: (formData.get("inst") as string) || null, paymentMethod: (formData.get("pm") as "sim_pm_ok") || "sim_pm_ok", eventId: String(formData.get("evt")) });
  redirect(`/paiement/retour?commande=${orderId}`);
}

export default async function SimulationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!config.allowSimulation) notFound();
  const sp = await searchParams;
  const amount = Number(sp.amount ?? 0);
  return (
    <div className="max-w-xl space-y-5">
      <Notice tone="warning" title="SIMULATION — aucun encaissement réel">
        Cette page remplace le prestataire de paiement en environnement de test. Elle déclenche le même traitement serveur qu&apos;un webhook vérifié.
      </Notice>
      <form action={simulate} className="card space-y-4">
        <input type="hidden" name="order" value={sp.order} />
        <input type="hidden" name="inst" value={sp.inst ?? ""} />
        <input type="hidden" name="evt" value={`sim_evt_${randomToken(8)}`} />
        <p className="font-heading text-2xl font-bold">Montant simulé : {formatEuros(amount)}</p>
        {sp.save === "1" && (
          <fieldset className="space-y-2">
            <legend className="label">Comportement des prélèvements futurs (échéancier)</legend>
            <label className="flex items-center gap-3"><input type="radio" name="pm" value="sim_pm_ok" defaultChecked className="h-5 w-5" /> Acceptés</label>
            <label className="flex items-center gap-3"><input type="radio" name="pm" value="sim_pm_decline" className="h-5 w-5" /> Refusés (test d&apos;impayé)</label>
            <label className="flex items-center gap-3"><input type="radio" name="pm" value="sim_pm_auth" className="h-5 w-5" /> Authentification requise</label>
          </fieldset>
        )}
        <div className="flex flex-wrap gap-3">
          <button name="outcome" value="success" className="btn-primary">Simuler un paiement accepté</button>
          <button name="outcome" value="cancel" className="btn-secondary">Abandonner</button>
        </div>
      </form>
    </div>
  );
}
