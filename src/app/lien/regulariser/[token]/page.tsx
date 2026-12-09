import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice } from "@/components/ui";
import { sha256 } from "@/lib/crypto";
import { config } from "@/lib/env";
import { formatDate } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { getProvider } from "@/lib/payments/provider";
import { registrationContact } from "@/lib/payments/ledger";
import { createSession, findOrCreateUser, getSession, setSessionCookie } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Régulariser une échéance", robots: { index: false } };

async function load(token: string) {
  const [inst] = await db.select().from(schema.installments).where(eq(schema.installments.regularizationTokenHash, sha256(token)));
  if (!inst || inst.status === "PAID" || inst.status === "CANCELLED") return null;
  const [plan] = await db.select().from(schema.paymentPlans).where(eq(schema.paymentPlans.id, inst.planId));
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, plan.orderId));
  return { inst, plan, order };
}

async function pay(formData: FormData) {
  "use server";
  const token = String(formData.get("token"));
  const d = await load(token);
  if (!d) redirect(`/lien/regulariser/${token}`);
  const c = await registrationContact(db, d.order.registrationId);
  if (!(await registrationForViewer(await getSession(), d.order.registrationId))) {
    const user = await findOrCreateUser(db, c.email);
    const { token: t } = await createSession(user.id, { scopeHouseholdId: d.order.householdId });
    await setSessionCookie(t);
  }
  const provider = await getProvider();
  const s = await provider.createCheckout({
    orderId: d.order.id, registrationId: d.order.registrationId, installmentId: d.inst.id, amountCents: d.inst.amountCents,
    description: `Régularisation échéance ${d.inst.seq} — ${c.reg.reference}`, customerEmail: c.email, saveForFuture: true,
    existingCustomerId: d.plan.providerCustomerId?.startsWith("cus_") ? d.plan.providerCustomerId : null,
    expiresAt: new Date(Date.now() + 40 * 60_000),
    successUrl: `${config.appUrl}/paiement/retour?commande=${d.order.id}`, cancelUrl: `${config.appUrl}/lien/regulariser/${token}`,
  });
  redirect(s.url);
}

export default async function Regularize({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await load(token);
  if (!d) return <div className="max-w-xl"><Notice tone="info" title="Rien à régulariser">Cette échéance est déjà réglée ou le lien n&apos;est plus valable.</Notice></div>;
  return (
    <form action={pay} className="max-w-md mx-auto card space-y-4">
      <h1 className="font-heading text-2xl font-bold">Régulariser une échéance</h1>
      <p>Échéance {d.inst.seq} du {formatDate(d.inst.dueDate)} : <strong>{formatEuros(d.inst.amountCents)}</strong></p>
      {d.inst.lastError && <p className="hint">Motif du précédent échec : {d.inst.lastError}</p>}
      <input type="hidden" name="token" value={token} />
      <button className="btn-primary w-full">Payer cette échéance</button>
    </form>
  );
}
