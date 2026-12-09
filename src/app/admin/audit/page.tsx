import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { formatInstant } from "@/lib/dates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Journal d'audit" };

export default async function Audit() {
  await requireStaff(["ADMIN"]);
  const rows = await db.select({ a: schema.auditLogs, u: schema.users }).from(schema.auditLogs).leftJoin(schema.users, eq(schema.users.id, schema.auditLogs.actorId)).orderBy(desc(schema.auditLogs.at)).limit(300);
  return (
    <>
      <PageTitle sub="Modifications de prix, accès sensibles (exports, connexions), décisions d'inscription et actions financières.">Journal d&apos;audit</PageTitle>
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Date</th><th>Auteur</th><th>Action</th><th>Objet</th><th>Détail</th></tr></thead>
        <tbody>{rows.map(({ a, u }) => (
          <tr key={a.id}><td className="whitespace-nowrap">{formatInstant(a.at)}</td><td>{u?.email ?? "système"}</td><td>{a.action}</td><td>{a.entity}{a.entityId ? ` ${a.entityId.slice(0, 8)}` : ""}</td>
            <td className="text-xs max-w-md"><code className="break-all">{a.after ? JSON.stringify(a.after).slice(0, 200) : ""}</code></td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
