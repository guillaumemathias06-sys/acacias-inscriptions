import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, StatusBadge } from "@/components/ui";
import { clientIp, getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";
import { installmentsAllowed } from "@/lib/catalog";
import { formatDate, todayParis } from "@/lib/dates";
import { HttpError } from "@/lib/errors";
import { formatEuros } from "@/lib/money";
import { computeQuote, type Quote } from "@/lib/pricing";
import { joinWaitlist, reserveForOfflinePayment, startCheckout } from "@/lib/registration";
import { MANDATE_TEXT } from "@/lib/payments/ledger";
import { config } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paiement" };

async function checkoutAction(formData: FormData) {
  "use server";
  const id = String(formData.get("registrationId"));
  const ctx = await getSession();
  const reg = await registrationForViewer(ctx, id);
  if (!reg) redirect("/espace");
  const choice = String(formData.get("mode") ?? "SINGLE");
  const mode = choice.startsWith("plan:") ? "INSTALLMENTS" : "SINGLE";
  const planOptionId = mode === "INSTALLMENTS" ? choice.slice(5) : null;
  let url: string;
  try {
    const r = await startCheckout({ registrationId: id, paymentMode: mode, planOptionId, mandateAccepted: formData.get("mandate") === "on", ip: await clientIp() });
    if (r.full) redirect(`/inscription/${id}/paiement?complet=1`);
    url = r.url;
  } catch (e) {
    if (e instanceof HttpError) redirect(`/inscription/${id}/paiement?erreur=${encodeURIComponent(e.message)}`);
    throw e;
  }
  redirect(url);
}

async function offlineAction(formData: FormData) {
  "use server";
  const id = String(formData.get("registrationId"));
  const reg = await registrationForViewer(await getSession(), id);
  if (!reg) redirect("/espace");
  let full = false;
  try {
    full = (await reserveForOfflinePayment(id)).full;
  } catch (e) {
    if (e instanceof HttpError) redirect(`/inscription/${id}/paiement?erreur=${encodeURIComponent(e.message)}`);
    throw e;
  }
  redirect(full ? `/inscription/${id}/paiement?complet=1` : `/espace/inscriptions/${id}?reserve=1`);
}

async function waitlistAction(formData: FormData) {
  "use server";
  const id = String(formData.get("registrationId"));
  const reg = await registrationForViewer(await getSession(), id);
  if (!reg) redirect("/espace");
  await joinWaitlist(id);
  redirect(`/espace/inscriptions/${id}?attente=1`);
}

export default async function PaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const reg = await registrationForViewer(await getSession(), id);
  if (!reg) {
    return (
      <div className="max-w-xl card">
        <h1 className="font-heading text-2xl font-bold">Accès au dossier</h1>
        <p className="mt-2">Pour des raisons de sécurité, ce dossier n&apos;est accessible qu&apos;après connexion par lien sécurisé envoyé à l&apos;adresse du responsable.</p>
        <Link href={`/compte/connexion?suite=/inscription/${id}/paiement`} className="btn-primary mt-4">Recevoir un lien de connexion</Link>
      </div>
    );
  }
  const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  const [variant] = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
  const [participant] = await db.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
  const [lic] = await db.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, reg.id));
  if (!["DRAFT", "PENDING_PAYMENT"].includes(reg.status)) redirect(`/espace/inscriptions/${reg.id}`);
  if (reg.status === "DRAFT" && offer.placementMode !== "DIRECT") notFound();

  const base = { offer, variant, birthDate: participant.birthDate, dayCount: reg.selectedDates.length, optionCodes: reg.optionCodes,
    licenceDeclaration: lic?.declaration ?? null, licenceWanted: (lic?.feeCents ?? 0) > 0 };
  let single: Quote | null = null; let quoteError: string | null = null;
  try { single = await computeQuote(db, { ...base, paymentMode: "SINGLE" }); } catch (e) { quoteError = e instanceof Error ? e.message : "Tarif indisponible"; }
  const plans = installmentsAllowed(offer)
    ? (await db.select().from(schema.paymentPlanOptions).where(eq(schema.paymentPlanOptions.offerId, offer.id))).filter((p) => p.active && p.laterDueDates.every((d) => d > todayParis()))
    : [];
  const planQuotes: { id: string; label: string; q: Quote }[] = [];
  for (const p of plans) {
    try { planQuotes.push({ id: p.id, label: p.label, q: await computeQuote(db, { ...base, paymentMode: "INSTALLMENTS", planOptionId: p.id }) }); } catch { /* échéancier non applicable */ }
  }
  const linkExpired = reg.paymentLinkExpiresAt && reg.paymentLinkExpiresAt < new Date();

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <p className="hint">Étape 5 sur 5 · Référence {reg.reference}</p>
        <h1 className="font-heading text-3xl font-bold">Récapitulatif et paiement</h1>
      </div>
      {sp.annule && <Notice tone="info" title="Paiement interrompu">Aucun montant n&apos;a été débité. Vous pouvez reprendre le paiement ci-dessous.</Notice>}
      {sp.erreur && <Notice tone="error" title="Le paiement n'a pas pu démarrer">{sp.erreur}</Notice>}
      {linkExpired && <Notice tone="warning" title="Lien expiré">Le délai de validation est dépassé. Contactez le club pour obtenir un nouveau lien.</Notice>}
      {sp.complet && (
        <Notice tone="warning" title="Ce créneau vient d'être complété">
          <p>Vous pouvez rejoindre la liste d&apos;attente (aucun paiement) ou choisir un autre créneau.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <form action={waitlistAction}><input type="hidden" name="registrationId" value={reg.id} /><button className="btn-primary btn-sm">Rejoindre la liste d&apos;attente</button></form>
            <Link href={`/offres/${offer.slug}`} className="btn-secondary btn-sm">Choisir un autre créneau</Link>
          </div>
        </Notice>
      )}

      <div className="card">
        <div className="flex flex-wrap justify-between gap-2">
          <div><p className="font-heading text-xl font-bold">{offer.title}</p><p className="hint">{variant.label} — {participant.firstName} {participant.lastName}</p></div>
          {reg.status !== "DRAFT" && <StatusBadge status={reg.status} />}
        </div>
        {quoteError ? <Notice tone="warning" title="Paiement indisponible">{quoteError}</Notice> : single && (
          <ul className="mt-4 divide-y divide-club-ice text-sm">
            {single.items.map((i) => <li key={i.label} className="flex justify-between py-2"><span>{i.label}{i.quantity > 1 ? ` × ${i.quantity}` : ""}</span><span className="font-semibold">{formatEuros(i.amountCents)}</span></li>)}
            <li className="flex justify-between py-3 font-heading text-xl font-bold"><span>Prix total</span><span>{formatEuros(single.totalCents)}</span></li>
          </ul>
        )}
        {single?.licence.pendingValidation && <p className="hint">Licence : situation à vérifier par le club. Un éventuel supplément vous sera demandé séparément après vérification.</p>}
        <p className="hint mt-2">Montants TTC le cas échéant ; régime fiscal et frais éventuels selon les conditions validées par le club.</p>
      </div>

      {single && !linkExpired && !sp.complet && config.paymentProvider === "none" && (
        <form action={offlineAction} className="card space-y-4">
          <input type="hidden" name="registrationId" value={reg.id} />
          <h2 className="font-heading text-xl font-bold">Règlement</h2>
          <p>{config.offlinePaymentInstructions}</p>
          <p className="hint">Votre place est réservée {config.offlinePaymentDays} jours à partir de maintenant. Montant à régler : <strong>{formatEuros(single.totalCents)}</strong>.</p>
          <button className="btn-primary w-full sm:w-auto">Réserver ma place</button>
        </form>
      )}
      {single && !linkExpired && !sp.complet && config.paymentProvider !== "none" && (
        <form action={checkoutAction} className="card space-y-4">
          <input type="hidden" name="registrationId" value={reg.id} />
          <fieldset className="space-y-3">
            <legend className="font-heading text-xl font-bold mb-2">Mode de règlement</legend>
            <label className="flex items-start gap-3 rounded-xl border border-club-surface2 p-3 cursor-pointer has-[:checked]:border-club-blue has-[:checked]:bg-club-ice">
              <input type="radio" name="mode" value="SINGLE" defaultChecked className="mt-1 h-5 w-5" />
              <span><span className="font-semibold">Paiement en une fois</span><span className="block hint">À payer maintenant : {formatEuros(single.totalCents)}</span></span>
            </label>
            {planQuotes.map((p) => (
              <label key={p.id} className="flex items-start gap-3 rounded-xl border border-club-surface2 p-3 cursor-pointer has-[:checked]:border-club-blue has-[:checked]:bg-club-ice">
                <input type="radio" name="mode" value={`plan:${p.id}`} className="mt-1 h-5 w-5" />
                <span className="flex-1">
                  <span className="font-semibold">{p.label}</span>
                  <span className="block hint">Prix total {formatEuros(p.q.totalCents)} · À payer maintenant : {formatEuros(p.q.schedule[0].amountCents)}</span>
                  <ul className="mt-1 text-sm">
                    {p.q.schedule.map((s) => <li key={s.seq}>Échéance {s.seq} — {s.seq === 1 ? "aujourd'hui" : formatDate(s.dueDate)} : <strong>{formatEuros(s.amountCents)}</strong></li>)}
                  </ul>
                </span>
              </label>
            ))}
          </fieldset>
          {planQuotes.length > 0 && (
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="mandate" className="mt-1 h-5 w-5 shrink-0" />
              <span>En cas de paiement en plusieurs fois : {MANDATE_TEXT}</span>
            </label>
          )}
          <p className="hint">Paiement sécurisé par {config.paymentProvider === "stripe" ? "Stripe" : "le prestataire de paiement"}. Aucune donnée de carte n&apos;est stockée par le club. Places réservées {config.holdMinutes} minutes pendant le paiement.</p>
          <button className="btn-primary w-full sm:w-auto">Payer</button>
        </form>
      )}
    </div>
  );
}
