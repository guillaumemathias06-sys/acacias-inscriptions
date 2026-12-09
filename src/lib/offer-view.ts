import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { groupAvailability, installmentsAllowed, variantsWithPrices } from "./catalog";
import { todayParis } from "./dates";

export const WEEKDAYS = ["", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

export async function getOfferView(slugOrId: string, opts: { byId?: boolean } = {}) {
  const [offer] = await db.select().from(schema.offers).where(opts.byId ? eq(schema.offers.id, slugOrId) : eq(schema.offers.slug, slugOrId));
  if (!offer) return null;
  const season = offer.seasonId ? (await db.select().from(schema.seasons).where(eq(schema.seasons.id, offer.seasonId)))[0] ?? null : null;
  const variants = await variantsWithPrices(db, offer.id);
  const groups = await db.select().from(schema.groups).where(eq(schema.groups.offerId, offer.id)).orderBy(asc(schema.groups.weekday), asc(schema.groups.startTime), asc(schema.groups.name));
  const links = groups.length ? await db.select().from(schema.groupVariants).where(inArray(schema.groupVariants.groupId, groups.map((g) => g.id))) : [];
  const avail = await groupAvailability(db, groups.map((g) => g.id));
  const today = todayParis();
  const sessions = groups.length
    ? await db.select().from(schema.activitySessions)
        .where(and(inArray(schema.activitySessions.groupId, groups.map((g) => g.id)), eq(schema.activitySessions.cancelled, false), sql`${schema.activitySessions.date} >= ${today}`))
        .orderBy(asc(schema.activitySessions.date))
    : [];
  // Places restantes par séance (journées de stage)
  const seatCounts = sessions.length
    ? (await db.execute<{ session_id: string; n: number }>(sql`select session_id, count(*)::int as n from seat_reservations
        where session_id in (${sql.join(sessions.map((s) => sql`${s.id}`), sql`, `)}) and (status = 'CONFIRMED' or (status = 'HOLD' and expires_at > now())) group by session_id`)).rows
    : [];
  const used = new Map(seatCounts.map((r) => [r.session_id, Number(r.n)]));
  const groupViews = groups.map((g) => {
    const gs = sessions.filter((s) => s.groupId === g.id);
    return {
      ...g,
      variantIds: links.filter((l) => l.groupId === g.id).map((l) => l.variantId),
      remaining: avail.get(g.id)?.remaining ?? null,
      sessionCount: gs.length,
      firstDate: gs[0]?.date ?? null,
      lastDate: gs[gs.length - 1]?.date ?? null,
      days: gs.map((s) => ({ date: s.date, remaining: g.capacityMax === null ? null : Math.max(0, g.capacityMax - (used.get(s.id) ?? 0)) })),
      schedule: [g.weekday ? WEEKDAYS[g.weekday] : null, g.startTime && g.endTime ? `${g.startTime.replace(":", " h ")}–${g.endTime.replace(":", " h ")}` : null].filter(Boolean).join(" · "),
    };
  });
  const options = await db.select().from(schema.offerOptions).where(and(eq(schema.offerOptions.offerId, offer.id), eq(schema.offerOptions.active, true)));
  const plans = installmentsAllowed(offer)
    ? await db.select().from(schema.paymentPlanOptions).where(and(eq(schema.paymentPlanOptions.offerId, offer.id), eq(schema.paymentPlanOptions.active, true)))
    : [];
  const state: "open" | "interest" | "closed" | "archived" | "draft" =
    offer.status === "ARCHIVED" ? "archived" : offer.status === "DRAFT" ? "draft" : offer.status === "UNPUBLISHED" || !offer.inInitialScope ? "closed" : offer.placementMode === "INTEREST" ? "interest" : "open";
  return { offer, season, variants, groups: groupViews, options, plans: plans.filter((p) => p.laterDueDates.every((d) => d > today)), state };
}
export type OfferView = NonNullable<Awaited<ReturnType<typeof getOfferView>>>;

export async function alternativesFor(offerId: string, sport: string) {
  return db.select().from(schema.offers)
    .where(and(eq(schema.offers.status, "PUBLISHED"), eq(schema.offers.inInitialScope, true), ne(schema.offers.id, offerId), eq(schema.offers.sport, sport as never)))
    .limit(4);
}
