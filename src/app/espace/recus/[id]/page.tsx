import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Logo } from "@/components/Logo";
import { getSession } from "@/lib/auth";
import { paymentForViewer } from "@/lib/access";
import { formatInstant } from "@/lib/dates";
import { formatEuros } from "@/lib/money";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reçu" };

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = await paymentForViewer(await getSession(), id);
  if (!row) notFound();
  const { p, o } = row;
  const [reg] = await db.select().from(schema.registrations).where(eq(schema.registrations.id, o.registrationId));
  const [part] = await db.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
  const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
  const refunds = await db.select().from(schema.refunds).where(eq(schema.refunds.paymentId, p.id));
  return (
    <article className="card max-w-2xl mx-auto space-y-4">
      <div className="flex items-start justify-between"><Logo size={72} /><div className="text-right"><p className="font-heading text-2xl font-bold">Reçu</p><p className="hint">N° {p.receiptNumber}</p></div></div>
      <p className="text-sm text-club-muted">Tennis Club Les Acacias — identité juridique et mentions à compléter par le club.</p>
      <table className="table"><tbody>
        <tr><th scope="row">Date</th><td>{formatInstant(p.receivedAt)}</td></tr>
        <tr><th scope="row">Inscription</th><td>{reg.reference} — {offer.title}</td></tr>
        <tr><th scope="row">Participant</th><td>{part.firstName} {part.lastName}</td></tr>
        <tr><th scope="row">Commande</th><td>{o.number} (total {formatEuros(o.totalCents)})</td></tr>
        <tr><th scope="row">Montant reçu</th><td className="font-bold">{formatEuros(p.amountCents)}</td></tr>
        <tr><th scope="row">Moyen</th><td>{p.method === "SIMULATION" ? "Simulation (aucun encaissement réel)" : p.method === "CARD" ? (p.provider === "manual" ? "Carte bancaire (terminal du club)" : "Carte bancaire") : p.method === "CHEQUE" ? "Chèque" : p.method === "TRANSFER" ? "Virement" : p.method}</td></tr>
        {refunds.filter((r) => r.status === "succeeded").map((r) => <tr key={r.id}><th scope="row">Remboursement</th><td>− {formatEuros(r.amountCents)} (avoir {r.creditNoteNumber})</td></tr>)}
      </tbody></table>
      <p className="hint">Ce reçu atteste un encaissement. Il ne constitue pas une facture ; le régime fiscal applicable est à confirmer par le club.</p>
      <PrintButton />
    </article>
  );
}
