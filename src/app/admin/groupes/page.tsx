import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { WEEKDAYS } from "@/lib/offer-view";
import { groupAvailability } from "@/lib/catalog";

export const dynamic = "force-dynamic";
export const metadata = { title: "Groupes" };

export default async function Groups({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "COACH"]);
  const rows = await db.select({ g: schema.groups, o: schema.offers }).from(schema.groups).innerJoin(schema.offers, eq(schema.offers.id, schema.groups.offerId))
    .where(ctx.user.staffRole === "COACH" ? eq(schema.groups.coachId, ctx.user.id) : undefined).orderBy(asc(schema.offers.title), asc(schema.groups.name));
  const avail = await groupAvailability(db, rows.map((r) => r.g.id));
  return (
    <>
      <PageTitle sub={ctx.user.staffRole === "COACH" ? "Vos groupes uniquement." : undefined}>Groupes et présences</PageTitle>
      <Flash sp={await searchParams} />
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>Groupe</th><th>Offre</th><th>Créneau</th><th>Séances à venir</th><th>Places restantes</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={5} className="hint">Aucun groupe.</td></tr> : rows.map(({ g, o }) => (
          <tr key={g.id}><td><Link href={`/admin/groupes/${g.id}`} className="font-semibold underline">{g.name}</Link></td><td>{o.title}</td>
            <td>{[g.periodLabel, g.weekday ? WEEKDAYS[g.weekday] : null, g.startTime].filter(Boolean).join(" · ")}</td>
            <td>{avail.get(g.id)?.sessions ?? 0}</td><td>{avail.get(g.id)?.remaining ?? "—"}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
