import { PageTitle, Notice } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { canExport, DATASETS } from "@/lib/exports";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Données" };

export default async function DataPage() {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "FINANCE_READ"]);
  const keys = Object.keys(DATASETS).filter((k) => canExport(ctx.user.staffRole, k));
  const counts = (await db.execute<{ t: string; n: number }>(sql`
    select 'familles' t, count(*)::int n from households union all select 'participants', count(*)::int from participants
    union all select 'inscriptions', count(*)::int from registrations union all select 'paiements', count(*)::int from payments
    union all select 'licences', count(*)::int from licence_records union all select 'presences', count(*)::int from attendance
    union all select 'demandes_info', count(*)::int from interest_requests union all select 'emails', count(*)::int from email_messages`)).rows;
  const n = (k: string) => counts.find((c) => c.t === k)?.n;
  return (
    <>
      <PageTitle sub="Téléchargez les données du site au format CSV (s'ouvre avec Excel ou Numbers). Chaque téléchargement est enregistré dans le journal d'audit.">Récupérer les données</PageTitle>
      <div className="card mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-heading text-xl font-bold">Tout télécharger</p>
          <p className="hint">Une archive .zip avec {keys.length} fichiers CSV{ctx.user.staffRole !== "ADMIN" ? " (ceux autorisés pour votre rôle)" : ""}.</p>
        </div>
        <a href="/api/admin/export/tout" className="btn-primary" download>Télécharger l&apos;archive (.zip)</a>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map((k) => (
          <div key={k} className="card !p-4 flex flex-col gap-2">
            <p className="font-semibold">{DATASETS[k].label}{n(k) !== undefined ? <span className="hint font-normal"> · {n(k)} ligne{(n(k) ?? 0) > 1 ? "s" : ""}</span> : null}</p>
            <p className="hint flex-1">{DATASETS[k].description}</p>
            <a href={`/api/admin/export/${k}`} className="btn-secondary btn-sm self-start" download>Télécharger (.csv)</a>
          </div>
        ))}
      </div>
      <div className="mt-6"><Notice tone="warning" title="Données personnelles">Ces fichiers contiennent des informations sur des mineurs et leurs familles : conservez-les en lieu sûr, ne les envoyez pas par email non chiffré, supprimez les copies inutiles. Les mots de passe ne sont jamais exportés.</Notice></div>
    </>
  );
}
