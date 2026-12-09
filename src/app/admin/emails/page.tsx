import { desc } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { config } from "@/lib/env";
import { formatInstant } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Emails" };

export default async function Emails() {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  const rows = await db.select().from(schema.emailMessages).orderBy(desc(schema.emailMessages.createdAt)).limit(200);
  return (
    <>
      <PageTitle sub={config.emailProvider === "outbox" ? "Mode test : aucun email réel n'est envoyé ; les messages sont conservés ici." : "Historique d'envoi. Chaque message a une clé d'unicité : une relance technique ne crée pas de doublon."}>Emails transactionnels</PageTitle>
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Date</th><th>Destinataire</th><th>Modèle</th><th>Objet</th><th>Statut</th><th>Tentatives</th></tr></thead>
        <tbody>{rows.map((m) => (
          <tr key={m.id}><td className="whitespace-nowrap">{formatInstant(m.createdAt)}</td><td>{m.to}</td><td>{m.template}</td>
            <td><details><summary className="cursor-pointer">{m.subject}</summary><pre className="whitespace-pre-wrap text-xs mt-2 font-body">{m.template === "login_link" ? m.text.replace(/jeton=[\w-]+/g, "jeton=•••") : m.text}</pre></details></td>
            <td>{m.status === "suppressed_test" ? "Non envoyé (test)" : m.status}</td><td>{m.attempts}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
