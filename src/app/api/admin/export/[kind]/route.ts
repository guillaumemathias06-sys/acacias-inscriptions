import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { zipSync, strToU8 } from "fflate";
import { db } from "@/db";
import { getSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { canExport, DATASETS, runExport } from "@/lib/exports";
import { todayParis } from "@/lib/dates";

const ALIASES: Record<string, string> = { registrations: "inscriptions", payments: "paiements" };

/** Exports CSV (UTF-8, Excel) protégés contre l'injection de formules. Chaque export est journalisé. */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind: raw } = await params;
  const kind = ALIASES[raw] ?? raw;
  const ctx = await getSession();
  if (!ctx?.mfaVerified || ctx.scopeHouseholdId || !ctx.user.staffRole) return new NextResponse("Non autorisé", { status: 401 });
  const u = new URL(req.url);
  const day = todayParis();
  const headersFor = (name: string, type: string) => ({ "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" });

  // Archive complète : tous les jeux de données autorisés pour ce rôle
  if (kind === "tout") {
    const files: Record<string, Uint8Array> = {};
    let total = 0;
    for (const key of Object.keys(DATASETS)) {
      if (!canExport(ctx.user.staffRole, key)) continue;
      const { headers, rows } = await runExport(key);
      files[`${key}.csv`] = strToU8(toCsv(headers, rows));
      total += rows.length;
    }
    files["LISEZMOI.txt"] = strToU8(`Export Les Acacias du ${day}\r\nFichiers CSV UTF-8, séparateur « ; » (ouvrir avec Excel ou Numbers).\r\nDonnées personnelles : à conserver de façon sécurisée et à ne pas diffuser.\r\n`);
    await audit(db, { actorId: ctx.user.id, action: "export.zip", entity: "tout", after: { fichiers: Object.keys(files).length, lignes: total } });
    return new NextResponse(new Uint8Array(zipSync(files)), { headers: headersFor(`acacias-donnees-${day}.zip`, "application/zip") });
  }

  // Liste d'un groupe (entraîneur : uniquement ses groupes)
  if (kind === "group") {
    const gid = u.searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(gid)) return new NextResponse("Groupe invalide", { status: 400 });
    const [g] = (await db.execute<{ coach_id: string | null }>(sql`select coach_id from groups where id = ${gid}`)).rows;
    if (!g || (ctx.user.staffRole === "COACH" && g.coach_id !== ctx.user.id)) return new NextResponse("Non autorisé", { status: 403 });
    const r = await db.execute<Record<string, unknown>>(sql`
      select distinct p.last_name, p.first_name, p.birth_date, reg.declared_level, p.emergency_contact_name, p.emergency_contact_phone, coalesce(gd.phone, p.phone) as phone, reg.reference
      from seat_reservations sr join activity_sessions s on s.id = sr.session_id join participants p on p.id = sr.participant_id
      join registrations reg on reg.id = sr.registration_id left join guardianships gd on gd.participant_id = p.id and gd.is_primary
      where s.group_id = ${gid} and sr.status = 'CONFIRMED' order by p.last_name, p.first_name`);
    const rows = r.rows.map((x) => [x.last_name, x.first_name, x.birth_date, x.declared_level, x.emergency_contact_name, x.emergency_contact_phone, x.phone, x.reference]);
    await audit(db, { actorId: ctx.user.id, action: "export.csv", entity: "group", entityId: gid, after: { rows: rows.length } });
    return new NextResponse(toCsv(["Nom", "Prénom", "Naissance", "Niveau déclaré", "Contact d'urgence", "Tél. urgence", "Tél. responsable / participant", "Référence"], rows),
      { headers: headersFor(`acacias-groupe-${day}.csv`, "text/csv; charset=utf-8") });
  }

  if (!canExport(ctx.user.staffRole, kind)) return new NextResponse("Non autorisé", { status: 403 });
  const { headers, rows } = await runExport(kind);
  await audit(db, { actorId: ctx.user.id, action: "export.csv", entity: kind, after: { rows: rows.length } });
  return new NextResponse(toCsv(headers, rows), { headers: headersFor(`acacias-${kind}-${day}.csv`, "text/csv; charset=utf-8") });
}
