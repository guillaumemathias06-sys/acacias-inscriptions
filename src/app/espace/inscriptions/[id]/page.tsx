import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Dl, Notice, StatusBadge } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";
import { formatDate, formatInstant } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { recomputeFinancialStatus } from "@/lib/payments/ledger";
import { WEEKDAYS } from "@/lib/offer-view";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mon dossier" };

async function requestCancellation(formData: FormData) {
  "use server";
  const id = String(formData.get("registrationId"));
  const ctx = await getSession();
  const reg = await registrationForViewer(ctx, id);
  if (!reg) notFound();
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);
  if (reason.length < 3) redirect(`/espace/inscriptions/${id}?annulation=motif`);
  await db.transaction(async (tx) => {
    await tx.insert(schema.cancellationRequests).values({ registrationId: id, reason });
    await audit(tx, { actorId: ctx!.user.id, action: "cancellation.request", entity: "registration", entityId: id });
  });
  redirect(`/espace/inscriptions/${id}?annulation=ok`);
}

export default async function RegistrationDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const reg = await registrationForViewer(await getSession(), id);
  if (!reg) notFound();
  const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  const [variant] = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
  const [p] = await db.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
  const comps = await db.select({ c: schema.registrationComponents, g: schema.groups }).from(schema.registrationComponents)
    .leftJoin(schema.groups, eq(schema.groups.id, schema.registrationComponents.groupId)).where(eq(schema.registrationComponents.registrationId, reg.id));
  const [lic] = await db.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, reg.id));
  const orders = await db.select().from(schema.orders).where(and(eq(schema.orders.registrationId, reg.id), eq(schema.orders.status, "committed")));
  const payments = orders.length ? await db.select().from(schema.payments).where(inArray(schema.payments.orderId, orders.map((o) => o.id))).orderBy(asc(schema.payments.receivedAt)) : [];
  const plans = orders.length ? await db.select().from(schema.paymentPlans).where(inArray(schema.paymentPlans.orderId, orders.map((o) => o.id))) : [];
  const insts = plans.length ? await db.select().from(schema.installments).where(inArray(schema.installments.planId, plans.map((x) => x.id))).orderBy(asc(schema.installments.seq)) : [];
  const fin = await db.transaction((tx) => recomputeFinancialStatus(tx, reg.id));
  const seats = await db.select({ s: schema.activitySessions }).from(schema.seatReservations)
    .innerJoin(schema.activitySessions, eq(schema.activitySessions.id, schema.seatReservations.sessionId))
    .where(and(eq(schema.seatReservations.registrationId, reg.id), eq(schema.seatReservations.status, "CONFIRMED"))).orderBy(asc(schema.activitySessions.date));
  const cancelReq = await db.select().from(schema.cancellationRequests).where(eq(schema.cancellationRequests.registrationId, reg.id));

  return (
    <div className="space-y-6 max-w-4xl">
      <Link href="/espace" className="hint underline">← Mon espace</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-bold">{offer.title}</h1>
        <div className="flex gap-2"><StatusBadge status={reg.status} /><StatusBadge status={reg.financialStatus} /></div>
      </div>
      {sp.reserve && <Notice tone="success" title="Place réservée">Un email récapitulatif vous a été envoyé. L&apos;inscription sera confirmée à réception du règlement au club.</Notice>}
      {sp.attente && <Notice tone="info" title="Vous êtes sur liste d'attente">Aucun paiement n&apos;est demandé. Si une place se libère, un lien vous sera envoyé avec un délai pour valider.</Notice>}
      {sp.annulation === "ok" && <Notice tone="success" title="Demande d'annulation transmise">Le club la traitera selon la politique d&apos;annulation de l&apos;offre.</Notice>}
      {reg.status === "PENDING_PAYMENT" && !(reg.snapshot as { offline?: boolean } | null)?.offline && (
        <Notice tone="warning" title="Paiement en attente">
          <Link href={`/inscription/${reg.id}/paiement`} className="btn-primary btn-sm mt-2">Reprendre le paiement</Link>
          {reg.holdExpiresAt && reg.holdExpiresAt > new Date() && <span className="block hint mt-1">Place réservée jusqu&apos;au {formatInstant(reg.holdExpiresAt)}.</span>}
        </Notice>
      )}

      <section className="card">
        <h2 className="font-heading text-xl font-bold mb-3">Dossier</h2>
        <Dl items={[
          ["Référence", reg.reference],
          ["Participant", `${p.firstName} ${p.lastName}`],
          ["Formule", `${variant.label}${variant.format ? ` — ${variant.format}` : ""}`],
          ["Groupe(s)", comps.map(({ c, g }) => `${c.label} : ${g ? `${g.name}${g.weekday ? ` (${WEEKDAYS[g.weekday]} ${g.startTime ?? ""})` : ""}` : "à attribuer par le club"}`).join(" · ")],
          ...(reg.selectedDates.length ? [["Dates", reg.selectedDates.map(formatDate).join(", ")] as [string, string]] : []),
          ["Niveau déclaré", reg.declaredLevel ?? "—"],
          ["Licence", lic ? <span key="l"><StatusBadge status={lic.status} />{lic.number ? ` n° ${lic.number}` : ""}{lic.declaration === "UNKNOWN" ? " — vérification par le club avant facturation" : ""}</span> : "Non applicable"],
          ["Séances", seats.length ? `${seats.length} séance(s), prochaine le ${formatDate(seats.find((s) => s.s.date >= new Date().toISOString().slice(0, 10))?.s.date ?? seats[0].s.date)}` : "—"],
        ]} />
      </section>

      <section className="card">
        <h2 className="font-heading text-xl font-bold mb-3">Paiements</h2>
        <Dl items={[["Prix total", formatEuros(reg.totalCents)], ["Payé", formatEuros(fin.paid - fin.refunded)], ["Reste dû", formatEuros(fin.due)]]} />
        {insts.length > 0 && (
          <table className="table mt-4"><caption className="sr-only">Échéancier</caption>
            <thead><tr><th>Échéance</th><th>Date</th><th>Montant</th><th>Statut</th></tr></thead>
            <tbody>{insts.map((i) => <tr key={i.id}><td>{i.seq}</td><td>{formatDate(i.dueDate)}</td><td>{formatEuros(i.amountCents)}</td><td><StatusBadge status={i.status} /></td></tr>)}</tbody>
          </table>
        )}
        {payments.length > 0 && (
          <ul className="mt-4 space-y-2">
            {payments.map((x) => (
              <li key={x.id} className="flex flex-wrap justify-between gap-2 text-sm">
                <span>{formatInstant(x.receivedAt)} — {formatEuros(x.amountCents)} ({x.method === "CARD" ? "carte" : x.method === "SIMULATION" ? "simulation" : x.method.toLowerCase()})</span>
                <Link href={`/espace/recus/${x.id}`} className="underline">Reçu {x.receiptNumber}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {offer.cancellationPolicy && <section className="card text-sm"><h2 className="font-heading text-xl font-bold mb-2">Conditions d&apos;annulation</h2><p className="whitespace-pre-line">{offer.cancellationPolicy}</p></section>}

      {reg.status !== "CANCELLED" && (
        <section className="card">
          <h2 className="font-heading text-xl font-bold mb-2">Demander une annulation</h2>
          {cancelReq.some((c) => c.status === "open") ? <p>Demande en cours de traitement par le club.</p> : (
            <form action={requestCancellation} className="space-y-3">
              <input type="hidden" name="registrationId" value={reg.id} />
              <label htmlFor="reason" className="label">Motif</label>
              <textarea id="reason" name="reason" required minLength={3} rows={3} className="input" aria-invalid={sp.annulation === "motif" || undefined} aria-describedby={sp.annulation === "motif" ? "reason-err" : undefined} />
              {sp.annulation === "motif" && <p id="reason-err" className="error-text">✕ Merci d&apos;indiquer un motif.</p>}
              <p className="hint">La demande est examinée selon la politique de l&apos;offre ; un remboursement n&apos;est pas automatique.</p>
              <button className="btn-danger btn-sm">Envoyer la demande</button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
