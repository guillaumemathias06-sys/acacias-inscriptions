import { redirect } from "next/navigation";
import { Notice } from "@/components/ui";
import { createSession, getSession, setSessionCookie, findOrCreateUser } from "@/lib/auth";
import { registrationFromPaymentToken } from "@/lib/registration";
import { registrationContact } from "@/lib/payments/ledger";
import { db } from "@/db";
import { registrationForViewer } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Valider l'inscription", robots: { index: false } };

async function open(formData: FormData) {
  "use server";
  const reg = await registrationFromPaymentToken(String(formData.get("token")));
  if (!reg || (reg.paymentLinkExpiresAt && reg.paymentLinkExpiresAt < new Date())) redirect(`/lien/paiement/x?expire=1`);
  if (!(await registrationForViewer(await getSession(), reg.id))) {
    const c = await registrationContact(db, reg.id);
    const user = await findOrCreateUser(db, c.email);
    const { token } = await createSession(user.id, { scopeHouseholdId: reg.householdId });
    await setSessionCookie(token);
  }
  redirect(`/inscription/${reg.id}/paiement`);
}

export default async function PaymentLink({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ expire?: string }> }) {
  const { token } = await params;
  const { expire } = await searchParams;
  const reg = expire ? null : await registrationFromPaymentToken(token);
  if (!reg || (reg.paymentLinkExpiresAt && reg.paymentLinkExpiresAt < new Date()) || reg.status !== "PENDING_PAYMENT") {
    return <div className="max-w-xl"><Notice tone="warning" title="Lien expiré ou déjà utilisé">Ce lien n&apos;est plus valable. Si l&apos;inscription est confirmée, elle apparaît dans votre espace ; sinon, contactez le club pour un nouveau lien.</Notice></div>;
  }
  return (
    <form action={open} className="max-w-md mx-auto card space-y-4 text-center">
      <h1 className="font-heading text-2xl font-bold">Une place vous est proposée</h1>
      <p>Référence {reg.reference}. Continuez pour vérifier le groupe et régler l&apos;inscription.</p>
      <input type="hidden" name="token" value={token} />
      <button className="btn-primary w-full">Continuer</button>
    </form>
  );
}
