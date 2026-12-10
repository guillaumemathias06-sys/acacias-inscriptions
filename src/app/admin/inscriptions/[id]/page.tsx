import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { Dl, Notice, StatusBadge } from "@/components/ui";
import { requireStaff, hasRole } from "@/lib/auth";
import { randomToken } from "@/lib/crypto";
import { ageAt, formatDate, formatInstant, todayParis } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { recomputeFinancialStatus } from "@/lib/payments/ledger";
import {
  billLicenceAction, cancelRegistrationAction, changeGroupAction, confirmWithoutPayment, decideCancellationRequest, licenceAction,
  collectNowAction, paymentLinkAction, placementAction, refundAction, releaseHoldAction, resolveExceptionAction,
} from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inscription" };

export default async function AdminRegistration({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "FINANCE_READ"]);
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, id));
  if (!reg) notFound();
  const canEdit = hasRole(ctx, ["ADMIN", "REGISTRAR"]);
  const isAdmin = hasRole(ctx, ["ADMIN"]);
  const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  const [variant] = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
  const [p] = await db.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
  const guardians = await db.select().from(schema.guardianships).where(eq(schema.guardianships.participantId, p.id));
  const comps = await db.select({ c: schema.registrationComponents, g: schema.groups }).from(schema.registrationComponents)
    .leftJoin(schema.groups, eq(schema.groups.id, schema.registrationComponents.groupId)).where(eq(schema.registrationComponents.registrationId, id)).orderBy(asc(schema.registrationComponents.id));
  const candidateGroups = await db.select({ g: schema.groups }).from(schema.groups)
    .innerJoin(schema.groupVariants, and(eq(schema.groupVariants.groupId, schema.groups.id), eq(schema.groupVariants.variantId, reg.variantId)));
  const [lic] = await db.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, id));
  const orders = await db.select().from(schema.orders).where(eq(schema.orders.registrationId, id)).orderBy(desc(schema.orders.createdAt));
  const payments = orders.length ? await db.select().from(schema.payments).where(inArray(schema.payments.orderId, orders.map((o) => o.id))).orderBy(asc(schema.payments.receivedAt)) : [];
  const refunds = payments.length ? await db.select().from(schema.refunds).where(inArray(schema.refunds.paymentId, payments.map((x) => x.id))) : [];
  const plans = orders.length ? await db.select().from(schema.paymentPlans).where(inArray(schema.paymentPlans.orderId, orders.map((o) => o.id))) : [];
  const insts = plans.length ? await db.select().from(schema.installments).where(inArray(schema.installments.planId, plans.map((x) => x.id))).orderBy(asc(schema.installments.seq)) : [];
  const consents = await db.select().from(schema.consents).where(eq(schema.consents.registrationId, id)).orderBy(asc(schema.consents.at));
  const cancelReqs = await db.select().from(schema.cancellationRequests).where(eq(schema.cancellationRequests.registrationId, id));
  const emails = await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.registrationId, id)).orderBy(desc(schema.emailMessages.createdAt));
  const [wl] = await db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.registrationId, id));
  const fin = await db.transaction((tx) => recomputeFinancialStatus(tx, id));
  const hid = <input type="hidden" name="registrationId" value={id} />;

  return (
    <div className="space-y-6">
      <Link href="/admin/inscriptions" className="hint underline">← Inscriptions</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-bold">{reg.reference} — {p.firstName} {p.lastName}</h1>
        <div className="flex gap-2"><StatusBadge status={reg.status} /><StatusBadge status={reg.financialStatus} /></div>
      </div>
      <Flash sp={sp} />
      {reg.exceptionNote && (
        <Notice tone="warning" title="Exception à traiter">
          <pre className="whitespace-pre-wrap text-sm font-body">{reg.exceptionNote}</pre>
          {canEdit && <form action={resolveExceptionAction} className="mt-2 flex flex-wrap gap-2 items-end">{hid}<input name="note" className="input max-w-sm" aria-label="Décision / note" placeholder="Décision prise" required /><button className="btn-secondary btn-sm">Ajouter une note</button></form>}
          {isAdmin && reg.status === "PENDING_VALIDATION" && <form action={confirmWithoutPayment} className="mt-2">{hid}<button className="btn-secondary btn-sm">Valider l&apos;inscription si une place est disponible</button></form>}
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="font-heading text-xl font-bold mb-3">Dossier</h2>
          <Dl items={[
            ["Offre", <Link key="o" className="underline" href={`/admin/offres/${offer.id}`}>{offer.title}</Link>],
            ["Formule", `${variant.label}${variant.format ? ` — ${variant.format}` : ""}`],
            ["Participant", `${p.firstName} ${p.lastName}, né(e) le ${formatDate(p.birthDate)} (${ageAt(p.birthDate, todayParis())} ans)`],
            ["Adresse", [p.street, p.street2, `${p.postalCode ?? ""} ${p.city ?? ""}`, p.country].filter(Boolean).join(", ")],
            ...(p.email ? [["Contact", `${p.email} · ${p.phone ?? ""}`] as [string, string]] : []),
            ["Urgence", p.emergencyContactName ? `${p.emergencyContactName} · ${p.emergencyContactPhone}` : "—"],
            ...guardians.map((g) => [`Responsable (${g.relationship})`, `${g.firstName} ${g.lastName} · ${g.email} · ${g.phone}`] as [string, string]),
            ["Niveau déclaré", `${reg.declaredLevel ?? "—"}${reg.playtomicLevel ? ` · Playtomic : ${reg.playtomicLevel}` : ""}`],
            ...(reg.availability ? [["Disponibilités", reg.availability] as [string, string]] : []),
            ...(reg.selectedDates.length ? [["Dates", reg.selectedDates.map(formatDate).join(", ")] as [string, string]] : []),
            ...(reg.optionCodes.length ? [["Options", reg.optionCodes.join(", ")] as [string, string]] : []),
            ["Provenance", reg.source],
            ["Créée le", formatInstant(reg.createdAt)],
            ...(reg.confirmedAt ? [["Confirmée le", formatInstant(reg.confirmedAt)] as [string, string]] : []),
            ...(wl ? [["Liste d'attente", `${wl.status}${wl.offerExpiresAt ? ` jusqu'au ${formatInstant(wl.offerExpiresAt)}` : ""}`] as [string, string]] : []),
          ]} />
        </section>

        <section className="card space-y-3">
          <h2 className="font-heading text-xl font-bold">Groupes</h2>
          <ul className="text-sm">{comps.map(({ c, g }) => <li key={c.id}>{c.label} : {g ? <Link className="underline" href={`/admin/groupes/${g.id}`}>{g.name}</Link> : <strong>à attribuer</strong>}</li>)}</ul>
          {canEdit && ["TO_PLACE", "PENDING_VALIDATION", "WAITLIST", "DRAFT", "PENDING_PAYMENT"].includes(reg.status) && (
            <form action={placementAction} className="space-y-2 border-t border-club-ice pt-3">
              {hid}
              <p className="font-semibold">Proposer un groupe (envoie un lien de validation et de paiement)</p>
              {comps.map(({ c }, i) => (
                <div key={c.id}><label className="label" htmlFor={`pg-${i}`}>{c.label}</label>
                  <select id={`pg-${i}`} name="groupIds" className="input" required>{candidateGroups.filter(({ g }) => !g.sport || g.sport === c.sport).map(({ g }) => <option key={g.id} value={g.id}>{g.name}{g.level ? ` — ${g.level}` : ""}</option>)}</select></div>
              ))}
              <button className="btn-primary btn-sm">Proposer ce placement</button>
            </form>
          )}
          {canEdit && reg.status === "CONFIRMED" && comps.map(({ c }) => (
            <form key={c.id} action={changeGroupAction} className="flex flex-wrap gap-2 items-end border-t border-club-ice pt-3">
              {hid}<input type="hidden" name="componentId" value={c.id} />
              <div><label className="label" htmlFor={`cg-${c.id}`}>Changer de groupe — {c.label}</label>
                <select id={`cg-${c.id}`} name="groupId" className="input">{candidateGroups.filter(({ g }) => !g.sport || g.sport === c.sport).map(({ g }) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
              <button className="btn-secondary btn-sm">Changer</button>
            </form>
          ))}
          {canEdit && ["DRAFT", "PENDING_PAYMENT"].includes(reg.status) && comps.every(({ c }) => c.groupId) && (
            <div className="flex flex-wrap gap-2 border-t border-club-ice pt-3">
              <form action={paymentLinkAction}>{hid}<button className="btn-secondary btn-sm">Envoyer un lien à la famille</button></form>
              {reg.status === "PENDING_PAYMENT" && <form action={releaseHoldAction}>{hid}<button className="btn-secondary btn-sm">Libérer la réservation</button></form>}
            </div>
          )}
        </section>
      </div>

      {lic && (
        <section className="card space-y-3">
          <h2 className="font-heading text-xl font-bold">Licence {lic.sport}</h2>
          <p className="text-sm">Déclaration : <strong>{lic.declaration === "HAS_LICENCE" ? "possède une licence" : lic.declaration === "NO_LICENCE" ? "pas de licence" : "ne sait pas"}</strong>{lic.number ? ` · n° ${lic.number}` : ""}{lic.licenceType ? ` · ${lic.licenceType}` : ""} · supplément : {lic.feeCents === null ? "à déterminer après vérification" : formatEuros(lic.feeCents)}{lic.feeBilled ? " (facturé)" : ""} · <StatusBadge status={lic.status} /></p>
          <p className="hint">Un export administratif n&apos;équivaut pas à la délivrance d&apos;une licence fédérale.</p>
          {canEdit && (
            <div className="flex flex-wrap gap-4">
              <form action={licenceAction} className="flex flex-wrap gap-2 items-end">
                {hid}<input type="hidden" name="licenceId" value={lic.id} />
                <div><label className="label" htmlFor="lic-status">Statut</label><select id="lic-status" name="status" defaultValue={lic.status} className="input">
                  {[["TO_VERIFY", "À vérifier"], ["VALID", "Valide"], ["TO_RENEW", "À renouveler"], ["TO_CREATE", "À créer"], ["NOT_APPLICABLE", "Non applicable"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
                <div><label className="label" htmlFor="lic-num">Numéro</label><input id="lic-num" name="number" defaultValue={lic.number ?? ""} className="input" /></div>
                <button className="btn-secondary btn-sm">Mettre à jour</button>
              </form>
              {!lic.feeBilled && lic.declaration !== "HAS_LICENCE" && (
                <form action={billLicenceAction} className="flex flex-wrap gap-2 items-end">{hid}
                  <div><label className="label" htmlFor="lic-amt">Supplément licence (€)</label><input id="lic-amt" name="amount" className="input w-28" /></div>
                  <button className="btn-secondary btn-sm">Facturer après vérification</button></form>
              )}
            </div>
          )}
        </section>
      )}

      <section className="card space-y-4">
        <h2 className="font-heading text-xl font-bold">Commandes et paiements</h2>
        <Dl items={[["Total engagé", formatEuros(reg.totalCents)], ["Encaissé", formatEuros(fin.paid)], ["Remboursé", formatEuros(fin.refunded)], ["Reste dû", formatEuros(fin.due)]]} />
        {orders.map((o) => (
          <p key={o.id} className="text-sm">Commande {o.number} — {formatEuros(o.totalCents)} — {o.paymentMode === "INSTALLMENTS" ? "échéancier" : "paiement unique"} — {o.status} ({o.provider}) — {formatInstant(o.createdAt)}</p>
        ))}
        {insts.length > 0 && (
          <table className="table"><caption className="text-left font-semibold">Échéancier</caption><thead><tr><th>#</th><th>Date</th><th>Montant</th><th>Statut</th><th>Tentatives</th><th>Erreur</th></tr></thead>
            <tbody>{insts.map((i) => <tr key={i.id}><td>{i.seq}</td><td>{formatDate(i.dueDate)}</td><td>{formatEuros(i.amountCents)}</td><td><StatusBadge status={i.status} /></td><td>{i.attemptCount}</td><td className="text-xs">{i.lastError ?? ""}</td></tr>)}</tbody></table>
        )}
        <table className="table"><caption className="text-left font-semibold">Encaissements</caption><thead><tr><th>Date</th><th>Reçu</th><th>Moyen</th><th>Montant</th><th>Statut</th><th>Justificatif</th><th>Remboursements</th></tr></thead>
          <tbody>{payments.length === 0 ? <tr><td colSpan={7} className="hint">Aucun encaissement.</td></tr> : payments.map((x) => {
            const rf = refunds.filter((r) => r.paymentId === x.id);
            return (
              <tr key={x.id}><td>{formatInstant(x.receivedAt)}</td><td>{x.receiptNumber}</td><td>{x.method}{x.provider === "manual" ? " (manuel)" : ""}</td><td>{formatEuros(x.amountCents)}</td><td><StatusBadge status={x.status} /></td><td className="text-xs">{x.proofNote ?? x.providerRef ?? ""}</td>
                <td className="text-xs">{rf.map((r) => <span key={r.id} className="block">{formatEuros(r.amountCents)} — {r.status} — {r.reason}{r.creditNoteNumber ? ` (${r.creditNoteNumber})` : ""}</span>)}
                  {isAdmin && (
                    <form action={refundAction} className="mt-1 flex flex-wrap gap-1 items-end">{hid}<input type="hidden" name="paymentId" value={x.id} /><input type="hidden" name="idempotencyKey" value={randomToken(12)} />
                      <input name="amount" aria-label="Montant à rembourser (€)" placeholder="€" className="input !min-h-[36px] w-20" /><input name="reason" aria-label="Motif" placeholder="Motif" className="input !min-h-[36px] w-32" />
                      <button className="btn-danger btn-sm">Rembourser</button></form>
                  )}
                </td></tr>
            );
          })}</tbody></table>
        {canEdit && !["CANCELLED", "TO_PLACE", "WAITLIST"].includes(reg.status) && fin.due > 0 && (
          <form id="encaisser" action={collectNowAction} className="grid sm:grid-cols-5 gap-2 items-end rounded-2xl border-2 border-club-blue p-4">{hid}
            <p className="sm:col-span-5 font-heading text-xl font-bold">Encaisser maintenant <span className="text-base font-body font-normal text-club-muted">— reste dû {formatEuros(fin.due)}</span></p>
            <div><label className="label" htmlFor="mp-m">Moyen</label><select id="mp-m" name="method" className="input"><option value="CARD">CB (terminal du club)</option><option value="CASH">Espèces</option><option value="CHEQUE">Chèque</option><option value="TRANSFER">Virement</option></select></div>
            <div><label className="label" htmlFor="mp-a">Montant (€)</label><input id="mp-a" name="amount" defaultValue={(fin.due / 100).toFixed(2).replace(".", ",")} className="input" inputMode="decimal" /></div>
            <div><label className="label" htmlFor="mp-p">Référence</label><input id="mp-p" name="proofNote" className="input" placeholder="N° chèque, ticket CB…" /></div>
            {insts.some((i) => i.status !== "PAID") ? <div><label className="label" htmlFor="mp-i">Échéance</label><select id="mp-i" name="installmentId" className="input"><option value="">—</option>{insts.filter((i) => i.status !== "PAID").map((i) => <option key={i.id} value={i.id}>n° {i.seq} ({formatEuros(i.amountCents)})</option>)}</select></div> : <span />}
            <button className="btn-primary">Encaisser</button>
            <p className="sm:col-span-5 hint">Confirme l&apos;inscription et envoie le reçu à la famille. Chèque et virement : référence obligatoire.</p>
          </form>
        )}
      </section>

      {cancelReqs.length > 0 && (
        <section className="card space-y-3"><h2 className="font-heading text-xl font-bold">Demandes d&apos;annulation</h2>
          {cancelReqs.map((c) => (
            <div key={c.id} className="rounded-xl border border-club-surface2 p-3 text-sm">
              <p>{formatInstant(c.createdAt)} — « {c.reason} » — <strong>{c.status === "open" ? "à traiter" : c.status === "accepted" ? "acceptée" : "refusée"}</strong>{c.decisionNote ? ` (${c.decisionNote})` : ""}</p>
              {canEdit && c.status === "open" && (
                <form action={decideCancellationRequest} className="mt-2 flex flex-wrap gap-2 items-end">{hid}<input type="hidden" name="requestId" value={c.id} />
                  <input name="note" className="input max-w-xs" aria-label="Note de décision" placeholder="Note (selon politique)" />
                  <button name="decision" value="accepted" className="btn-secondary btn-sm">Accepter et annuler</button>
                  <button name="decision" value="refused" className="btn-secondary btn-sm">Refuser</button></form>
              )}
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card"><h2 className="font-heading text-xl font-bold mb-2">Consentements</h2>
          <ul className="text-sm">{consents.map((c) => <li key={c.id}>{formatInstant(c.at)} — {c.kind} : <strong>{c.granted ? "oui" : "non"}</strong> ({c.textVersion.slice(0, 40)})</li>)}</ul></section>
        <section className="card"><h2 className="font-heading text-xl font-bold mb-2">Emails</h2>
          <ul className="text-sm">{emails.map((e) => <li key={e.id}>{formatInstant(e.createdAt)} — {e.subject} — <em>{e.status === "suppressed_test" ? "non envoyé (test)" : e.status}</em></li>)}</ul></section>
      </div>

      {canEdit && reg.status !== "CANCELLED" && (
        <form action={cancelRegistrationAction} className="card !p-4 flex flex-wrap gap-3 items-end">{hid}
          <div className="flex-1 min-w-[200px]"><label htmlFor="reason" className="label">Annuler l&apos;inscription (motif)</label><input id="reason" name="reason" required className="input" /></div>
          <button className="btn-danger">Annuler l&apos;inscription</button>
          <p className="hint w-full">Libère les places et annule les échéances futures. Le remboursement est une action séparée, selon la politique de l&apos;offre.</p>
        </form>
      )}
    </div>
  );
}
