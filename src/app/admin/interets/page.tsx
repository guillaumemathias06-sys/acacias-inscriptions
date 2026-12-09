import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { formatInstant } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demandes d'information" };

export default async function Interests() {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  const rows = await db.select({ i: schema.interestRequests, o: schema.offers }).from(schema.interestRequests).innerJoin(schema.offers, eq(schema.offers.id, schema.interestRequests.offerId)).orderBy(desc(schema.interestRequests.createdAt));
  return (
    <>
      <PageTitle sub="« Être informé » / « Demander les dates » : aucune réservation ni paiement associé.">Demandes d&apos;information</PageTitle>
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Date</th><th>Offre</th><th>Nom</th><th>Contact</th><th>Message</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={5} className="hint">Aucune demande.</td></tr> : rows.map(({ i, o }) => <tr key={i.id}><td>{formatInstant(i.createdAt)}</td><td>{o.title}</td><td>{i.name}</td><td>{i.email}<span className="block hint">{i.phone}</span></td><td>{i.message}</td></tr>)}</tbody>
      </table></div>
    </>
  );
}
