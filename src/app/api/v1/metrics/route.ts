import { NextResponse } from "next/server";
import { apiReadAuthorized } from "@/lib/api-auth";
import { byCategory, DEFINITIONS, fillByGroup, headline, receivables, registrationsBy } from "@/lib/metrics";
import { todayParis } from "@/lib/dates";

/** Indicateurs agrégés (aucune donnée personnelle). ?from=YYYY-MM-DD&to=YYYY-MM-DD */
export async function GET(req: Request) {
  if (!apiReadAuthorized(req)) return new NextResponse("Non autorisé", { status: 401 });
  const u = new URL(req.url);
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(u.searchParams.get("from") ?? "") ? u.searchParams.get("from")! : "2000-01-01";
  const to = re.test(u.searchParams.get("to") ?? "") ? u.searchParams.get("to")! : todayParis();
  const period = { from, to };
  return NextResponse.json({
    period, currency: "EUR", amountsIn: "cents", definitions: DEFINITIONS,
    headline: await headline(period), receivables: await receivables(), byCategory: await byCategory(period),
    byOffer: await registrationsBy("offer", period), bySport: await registrationsBy("sport", period), byAge: await registrationsBy("age", period),
    bySource: await registrationsBy("source", period), fill: (await fillByGroup()).map(({ group_id, ...r }) => ({ groupId: group_id, ...r })),
  });
}
