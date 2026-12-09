import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { PageTitle, StatusBadge } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { KIND_LABEL, SPORT_LABEL, AUDIENCE_LABEL, publicationIssues } from "@/lib/catalog";

export const dynamic = "force-dynamic";
export const metadata = { title: "Offres" };

export default async function Offers({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  const sp = await searchParams;
  const offers = await db.select().from(schema.offers).orderBy(asc(schema.offers.inInitialScope), asc(schema.offers.kind), asc(schema.offers.title));
  const issues = new Map<string, number>();
  for (const o of offers) issues.set(o.id, (await db.transaction((tx) => publicationIssues(tx, o.id))).length);
  const scoped = offers.filter((o) => o.inInitialScope);
  const out = offers.filter((o) => !o.inInitialScope);
  const Table = ({ rows }: { rows: typeof offers }) => (
    <div className="card overflow-x-auto">
      <table className="table">
        <thead><tr><th>Offre</th><th>Type</th><th>Sport</th><th>Public</th><th>Statut</th><th>Publication</th></tr></thead>
        <tbody>{rows.map((o) => (
          <tr key={o.id}>
            <td><Link className="font-semibold underline" href={`/admin/offres/${o.id}`}>{o.title}</Link><span className="block hint">/{o.slug}</span></td>
            <td>{KIND_LABEL[o.kind]}</td><td>{SPORT_LABEL[o.sport]}</td><td>{AUDIENCE_LABEL[o.audience]}</td>
            <td><StatusBadge status={o.status} /></td>
            <td>{issues.get(o.id) ? <span className="text-[color:var(--warning)] font-semibold">{issues.get(o.id)} point(s) à compléter</span> : <span className="text-[color:var(--success)] font-semibold">✓ Prête</span>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle sub="Catalogue importé du site en brouillon : saison, créneaux, capacités, âges, licences et conditions à valider avant publication.">Offres</PageTitle>
        <Link href="/admin/offres/nouvelle" className="btn-primary">Nouvelle offre</Link></div>
      <Flash sp={sp} />
      <Table rows={scoped} />
      {out.length > 0 && <><h2 className="font-heading text-2xl font-bold mt-8 mb-3">Hors périmètre initial (non vendues)</h2><Table rows={out} /></>}
    </>
  );
}
