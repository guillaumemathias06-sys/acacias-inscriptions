import { isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { staffAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Équipe" };
const ROLES = [["ADMIN", "Administrateur"], ["REGISTRAR", "Gestion des inscriptions"], ["COACH", "Entraîneur (ses groupes)"], ["FINANCE_READ", "Lecture financière"]];

export default async function Team({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN"]);
  const staff = await db.select().from(schema.users).where(isNotNull(schema.users.staffRole));
  return (
    <>
      <PageTitle sub="Connexion par lien email + code TOTP obligatoire. Les entraîneurs ne voient que leurs groupes, sans paiements.">Équipe</PageTitle>
      <Flash sp={await searchParams} />
      <div className="card overflow-x-auto mb-6"><table className="table">
        <thead><tr><th>Email</th><th>Rôle</th><th>Double authentification</th><th>Actions</th></tr></thead>
        <tbody>{staff.map((u) => (
          <tr key={u.id}><td>{u.email}{u.id === ctx.user.id ? " (vous)" : ""}</td>
            <td><form action={staffAction} className="flex gap-2"><input type="hidden" name="op" value="role" /><input type="hidden" name="userId" value={u.id} />
              <select name="role" defaultValue={u.staffRole ?? ""} aria-label={`Rôle de ${u.email}`} className="input !min-h-[36px]">{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><button className="btn-secondary btn-sm">OK</button></form></td>
            <td>{u.totpEnabledAt ? "Activée" : "À configurer à la 1re connexion"}</td>
            <td className="flex flex-wrap gap-2">{u.id !== ctx.user.id && (<>
              <form action={staffAction}><input type="hidden" name="op" value="reset-mfa" /><input type="hidden" name="userId" value={u.id} /><button className="btn-secondary btn-sm">Réinitialiser TOTP</button></form>
              <form action={staffAction}><input type="hidden" name="op" value="disable" /><input type="hidden" name="userId" value={u.id} /><button className="btn-danger btn-sm">Retirer l&apos;accès</button></form></>)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <form action={staffAction} className="card grid sm:grid-cols-5 gap-3 items-end">
        <input type="hidden" name="op" value="add" />
        <div><label htmlFor="email" className="label">Email</label><input id="email" name="email" type="email" required className="input" /></div>
        <div><label htmlFor="firstName" className="label">Prénom</label><input id="firstName" name="firstName" className="input" /></div>
        <div><label htmlFor="lastName" className="label">Nom</label><input id="lastName" name="lastName" className="input" /></div>
        <div><label htmlFor="role" className="label">Rôle</label><select id="role" name="role" className="input">{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <button className="btn-primary btn-sm">Ajouter</button>
      </form>
    </>
  );
}
