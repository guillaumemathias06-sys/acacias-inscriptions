import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSession, hasRole } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";

/** Exports CSV UTF-8 protégés contre l'injection de formules. Chaque export est journalisé. */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const ctx = await getSession();
  if (!ctx?.mfaVerified || ctx.scopeHouseholdId || !ctx.user.staffRole) return new NextResponse("Non autorisé", { status: 401 });
  const u = new URL(req.url);
  let headers: string[] = []; let rows: unknown[][] = [];
  if (kind === "registrations" && hasRole(ctx, ["ADMIN", "REGISTRAR", "FINANCE_READ"])) {
    const r = await db.execute<Record<string, unknown>>(sql`
      select r.reference, r.status, r.financial_status, o.title as offre, v.label as formule, s.name as saison, p.last_name, p.first_name, p.birth_date,
        g.email as resp_email, g.phone as resp_phone, coalesce(p.email,'') as email_adulte, r.declared_level, r.total_cents, r.source, c.code as campagne,
        (select string_agg(gr.name, ' + ') from registration_components rc join groups gr on gr.id = rc.group_id where rc.registration_id = r.id) as groupes,
        l.status as licence_statut, l.number as licence_numero, r.created_at, r.confirmed_at
      from registrations r join offers o on o.id = r.offer_id join offer_variants v on v.id = r.variant_id join participants p on p.id = r.participant_id
      left join seasons s on s.id = o.season_id left join guardianships g on g.participant_id = p.id and g.is_primary
      left join campaigns c on c.id = r.campaign_id left join licence_records l on l.registration_id = r.id
      where (${u.searchParams.get("offre") ?? ""} = '' or o.id::text = ${u.searchParams.get("offre") ?? ""})
      order by r.created_at desc`);
    headers = ["Référence", "Statut", "Statut financier", "Offre", "Formule", "Saison", "Nom", "Prénom", "Naissance", "Email responsable", "Tél. responsable", "Email adulte", "Niveau déclaré", "Total (€)", "Provenance", "Campagne", "Groupes", "Licence", "N° licence", "Créée le", "Confirmée le"];
    rows = r.rows.map((x) => [x.reference, x.status, x.financial_status, x.offre, x.formule, x.saison, x.last_name, x.first_name, x.birth_date, x.resp_email, x.resp_phone, x.email_adulte, x.declared_level, ((x.total_cents as number) ?? 0) / 100, x.source, x.campagne, x.groupes, x.licence_statut, x.licence_numero, x.created_at, x.confirmed_at]);
  } else if (kind === "payments" && hasRole(ctx, ["ADMIN", "FINANCE_READ"])) {
    const r = await db.execute<Record<string, unknown>>(sql`
      select p.receipt_number, p.received_at, p.method, p.provider, p.status, p.amount_cents, p.provider_ref, p.proof_note, o.number, r.reference, i.seq,
        coalesce((select sum(rf.amount_cents) from refunds rf where rf.payment_id = p.id and rf.status = 'succeeded'),0) as refunded,
        (select string_agg(it.category::text || ':' || a.amount_cents, ' ') from payment_allocations a left join order_items it on it.id = a.order_item_id where a.payment_id = p.id) as allocation
      from payments p join orders o on o.id = p.order_id join registrations r on r.id = o.registration_id left join installments i on i.id = p.installment_id
      order by p.received_at desc`);
    headers = ["Reçu", "Date", "Moyen", "Prestataire", "Statut", "Montant (€)", "Remboursé (€)", "Réf. prestataire", "Justificatif", "Commande", "Inscription", "Échéance", "Affectation (centimes)"];
    rows = r.rows.map((x) => [x.receipt_number, x.received_at, x.method, x.provider, x.status, (x.amount_cents as number) / 100, Number(x.refunded) / 100, x.provider_ref, x.proof_note, x.number, x.reference, x.seq, x.allocation]);
  } else if (kind === "group") {
    const gid = u.searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(gid)) return new NextResponse("Groupe invalide", { status: 400 });
    const [g] = (await db.execute<{ coach_id: string | null }>(sql`select coach_id from groups where id = ${gid}`)).rows;
    if (!g || (ctx.user.staffRole === "COACH" && g.coach_id !== ctx.user.id)) return new NextResponse("Non autorisé", { status: 403 });
    const r = await db.execute<Record<string, unknown>>(sql`
      select p.last_name, p.first_name, p.birth_date, r.declared_level, p.emergency_contact_name, p.emergency_contact_phone, coalesce(gd.phone, p.phone) as phone, r.reference
      from group_memberships m join participants p on p.id = m.participant_id join registration_components rc on rc.id = m.component_id
      join registrations r on r.id = rc.registration_id left join guardianships gd on gd.participant_id = p.id and gd.is_primary
      where m.group_id = ${gid} and m.active and r.status = 'CONFIRMED' order by p.last_name, p.first_name`);
    headers = ["Nom", "Prénom", "Naissance", "Niveau déclaré", "Contact d'urgence", "Tél. urgence", "Tél. responsable / participant", "Référence"];
    rows = r.rows.map((x) => [x.last_name, x.first_name, x.birth_date, x.declared_level, x.emergency_contact_name, x.emergency_contact_phone, x.phone, x.reference]);
  } else return new NextResponse("Non autorisé", { status: 403 });
  await audit(db, { actorId: ctx.user.id, action: "export.csv", entity: kind, entityId: u.searchParams.get("id"), after: { rows: rows.length } });
  return new NextResponse(toCsv(headers, rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="acacias-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
}
