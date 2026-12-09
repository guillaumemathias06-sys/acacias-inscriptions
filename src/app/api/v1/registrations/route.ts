import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { apiReadAuthorized } from "@/lib/api-auth";

/** Inscriptions pseudonymisées (identifiants stables, sans nom ni coordonnées) pour le pilotage. */
export async function GET(req: Request) {
  if (!apiReadAuthorized(req)) return new NextResponse("Non autorisé", { status: 401 });
  const rows = await db.execute(sql`
    select r.id, r.reference, r.status, r.financial_status, r.total_cents, r.source, r.created_at, r.confirmed_at,
      r.participant_id, r.household_id, o.id as offer_id, o.title as offer, o.sport, o.kind, s.name as season,
      date_part('year', age(coalesce(s.age_reference_date, current_date), p.birth_date))::int as age_at_reference
    from registrations r join offers o on o.id = r.offer_id join participants p on p.id = r.participant_id
    left join seasons s on s.id = o.season_id order by r.created_at desc limit 5000`);
  return NextResponse.json({ data: rows.rows });
}
