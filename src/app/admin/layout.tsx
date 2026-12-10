import Link from "next/link";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: { default: "Administration", template: "%s — Admin Les Acacias" }, robots: { index: false } };

const NAV: [string, string, string[]][] = [
  ["/admin", "Tableau de bord", ["ADMIN", "REGISTRAR", "FINANCE_READ"]],
  ["/admin/inscriptions", "Inscriptions", ["ADMIN", "REGISTRAR", "FINANCE_READ"]],
  ["/admin/offres", "Offres", ["ADMIN", "REGISTRAR"]],
  ["/admin/groupes", "Groupes & présences", ["ADMIN", "REGISTRAR", "COACH"]],
  ["/admin/paiements", "Paiements", ["ADMIN", "FINANCE_READ"]],
  ["/admin/campagnes", "Campagnes", ["ADMIN", "REGISTRAR"]],
  ["/admin/donnees", "Données", ["ADMIN", "REGISTRAR", "FINANCE_READ"]],
  ["/admin/saisons", "Saisons & licences", ["ADMIN"]],
  ["/admin/interets", "Demandes d'info", ["ADMIN", "REGISTRAR"]],
  ["/admin/import", "Reprise ancien parcours", ["ADMIN"]],
  ["/admin/emails", "Emails", ["ADMIN", "REGISTRAR"]],
  ["/admin/audit", "Journal d'audit", ["ADMIN"]],
  ["/admin/equipe", "Équipe", ["ADMIN"]],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSession();
  const role = ctx?.mfaVerified && !ctx.scopeHouseholdId ? ctx.user.staffRole : null;
  return (
    <div className="-mt-4">
      {role && (
        <nav aria-label="Administration" className="mb-6 -mx-4 px-4 overflow-x-auto">
          <ul className="flex gap-1 min-w-max border-b border-club-surface2 pb-2">
            {NAV.filter(([, , r]) => r.includes(role)).map(([href, label]) => (
              <li key={href}><Link href={href} className="btn btn-sm hover:bg-club-ice text-club-ink">{label}</Link></li>
            ))}
            <li className="ml-auto"><form action="/compte/deconnexion" method="post"><button className="btn btn-sm text-club-muted hover:bg-club-ice">Déconnexion ({ctx!.user.email})</button></form></li>
          </ul>
        </nav>
      )}
      {children}
    </div>
  );
}
