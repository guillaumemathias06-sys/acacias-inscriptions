import { sql } from "drizzle-orm";
import { db } from "@/db";
import { todayParis } from "./dates";

/**
 * Indicateurs du tableau de bord. Chaque mesure porte sa définition et sa base de date.
 * Le montant encaissé n'est ni un résultat comptable ni une marge (coûts des coachs et charges non inclus).
 */
export type Period = { from: string; to: string }; // dates civiles incluses
const ACTIVE = sql`('PENDING_PAYMENT','CONFIRMED')`;

export const DEFINITIONS: Record<string, string> = {
  participants: "Participants distincts ayant au moins une inscription confirmée dont la commande a été passée sur la période (date de vente).",
  households: "Familles (foyers) distinctes correspondant aux inscriptions confirmées de la période (date de vente).",
  registrations: "Inscriptions confirmées dont la date de confirmation tombe dans la période (date de vente). Une formule Duo compte pour une inscription.",
  ordered: "Total des commandes engagées (montant figé à la commande) — date de vente.",
  collected: "Encaissements réussis (carte, chèque, virement…) — date d'encaissement. Hors remboursements.",
  refunded: "Remboursements effectués — date du remboursement.",
  outstanding: "Reste à encaisser sur les inscriptions non annulées : total engagé − encaissé net, toutes périodes.",
  overdue: "Échéances échues non réglées (au-delà du délai de grâce ou en échec) — à la date du jour.",
  dueToDate: "Échéances non réglées dont la date est passée ou aujourd'hui.",
  future: "Échéances planifiées à venir (non encore exigibles).",
  fill: "Places occupées (confirmées) / capacité, par séance datée — date d'activité.",
  attendance: "Présences pointées / places confirmées sur les séances passées pointées — date d'activité.",
};

export async function headline(period: Period) {
  const r = await db.execute<Record<string, number>>(sql`
    with confirmed as (
      select r.* from registrations r
      where r.status = 'CONFIRMED' and (r.confirmed_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to}
    )
    select
      (select count(distinct participant_id) from confirmed)::int as participants,
      (select count(distinct household_id) from confirmed)::int as households,
      (select count(*) from confirmed)::int as registrations,
      (select coalesce(sum(o.total_cents),0) from orders o where o.status = 'committed'
         and (o.created_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to})::int as ordered,
      (select coalesce(sum(p.amount_cents),0) from payments p where p.status in ('SUCCEEDED','DISPUTED')
         and (p.received_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to})::int as collected,
      (select coalesce(sum(rf.amount_cents),0) from refunds rf where rf.status = 'succeeded'
         and (rf.created_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to})::int as refunded`);
  return r.rows[0];
}

export async function receivables(today = todayParis()) {
  const r = await db.execute<{ dueToDate: number; future: number; overdue: number }>(sql`
    select
      coalesce(sum(case when i.due_date <= ${today} then i.amount_cents end),0)::int as "dueToDate",
      coalesce(sum(case when i.due_date > ${today} then i.amount_cents end),0)::int as future,
      coalesce(sum(case when i.status in ('FAILED','REQUIRES_ACTION') or i.due_date < (${today}::date - 3) then i.amount_cents end),0)::int as overdue
    from installments i join payment_plans pl on pl.id = i.plan_id join orders o on o.id = pl.order_id
    join registrations r on r.id = o.registration_id
    where i.status in ('SCHEDULED','PROCESSING','FAILED','REQUIRES_ACTION') and r.status <> 'CANCELLED'`);
  const o = await db.execute<{ outstanding: number }>(sql`
    select coalesce(sum(greatest(0, r.total_cents - coalesce(net.n,0))),0)::int as outstanding
    from registrations r
    left join lateral (
      select coalesce(sum(a.amount_cents),0)
        - coalesce((select sum(rf.amount_cents) from refunds rf where rf.status='succeeded'
                    and rf.payment_id in (select a2.payment_id from payment_allocations a2 where a2.registration_id = r.id)),0) as n
      from payment_allocations a join payments p on p.id = a.payment_id
      where a.registration_id = r.id and p.status in ('SUCCEEDED','DISPUTED')) net on true
    where r.status in ${ACTIVE} and exists (select 1 from orders o where o.registration_id = r.id and o.status = 'committed')`);
  return { ...r.rows[0], outstanding: o.rows[0].outstanding };
}

/** Montants commandés par catégorie (écoles, stages, licences, options, frais) — lignes distinctes. */
export async function byCategory(period: Period) {
  const r = await db.execute<{ category: string; amount: number; lines: number }>(sql`
    select it.category, sum(it.amount_cents)::int as amount, count(*)::int as lines
    from order_items it join orders o on o.id = it.order_id
    where o.status = 'committed' and (o.created_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to}
    group by it.category order by it.category`);
  return r.rows;
}

export async function registrationsBy(dimension: "offer" | "sport" | "season" | "age" | "source" | "group", period: Period) {
  const dim = {
    offer: sql`o.title`,
    sport: sql`o.sport::text`,
    season: sql`coalesce(s.name, '—')`,
    age: sql`case when date_part('year', age(coalesce(s.age_reference_date, current_date), p.birth_date)) < 7 then '≤ 6 ans'
                  when date_part('year', age(coalesce(s.age_reference_date, current_date), p.birth_date)) <= 10 then '7–10 ans'
                  when date_part('year', age(coalesce(s.age_reference_date, current_date), p.birth_date)) <= 14 then '11–14 ans'
                  when date_part('year', age(coalesce(s.age_reference_date, current_date), p.birth_date)) <= 18 then '15–18 ans'
                  else 'Adultes' end`,
    source: sql`r.source::text || coalesce(' · ' || c.code, '')`,
    group: sql`coalesce(g.name, 'À placer')`,
  }[dimension];
  const joinGroup = dimension === "group"
    ? sql`left join registration_components rc on rc.registration_id = r.id left join groups g on g.id = rc.group_id`
    : sql``;
  const r = await db.execute<{ key: string; registrations: number; participants: number }>(sql`
    select ${dim} as key, count(distinct r.id)::int as registrations, count(distinct r.participant_id)::int as participants
    from registrations r join offers o on o.id = r.offer_id join participants p on p.id = r.participant_id
    left join seasons s on s.id = o.season_id left join campaigns c on c.id = r.campaign_id ${joinGroup}
    where r.status = 'CONFIRMED' and (r.confirmed_at at time zone 'Europe/Paris')::date between ${period.from} and ${period.to}
    group by 1 order by 2 desc`);
  return r.rows;
}

export async function fillByGroup() {
  const r = await db.execute<{ group_id: string; group_name: string; offer: string; capacity: number | null; next_date: string | null; used: number; held: number }>(sql`
    select g.id as group_id, g.name as group_name, o.title as offer, g.capacity_max as capacity, s.date::text as next_date,
      coalesce((select count(*) from seat_reservations r where r.session_id = s.id and r.status = 'CONFIRMED'),0)::int as used,
      coalesce((select count(*) from seat_reservations r where r.session_id = s.id and r.status = 'HOLD' and r.expires_at > now()),0)::int as held
    from groups g join offers o on o.id = g.offer_id
    left join lateral (select * from activity_sessions s where s.group_id = g.id and s.cancelled = false and s.date >= ${todayParis()} order by s.date limit 1) s on true
    order by o.title, g.name`);
  return r.rows;
}

export async function attendanceRate(period: Period) {
  const r = await db.execute<{ theoretical: number; present: number; absent: number; excused: number }>(sql`
    select
      count(distinct (r.session_id, r.participant_id))::int as theoretical,
      count(*) filter (where a.status = 'PRESENT')::int as present,
      count(*) filter (where a.status = 'ABSENT')::int as absent,
      count(*) filter (where a.status = 'EXCUSED')::int as excused
    from seat_reservations r join activity_sessions s on s.id = r.session_id
    left join attendance a on a.session_id = r.session_id and a.participant_id = r.participant_id
    where r.status = 'CONFIRMED' and s.date between ${period.from} and ${period.to} and s.date < ${todayParis()}
      and exists (select 1 from attendance a2 where a2.session_id = s.id)`);
  return r.rows[0];
}

/** Réinscription : part des participants confirmés de la saison A également confirmés en saison B. */
export async function reenrollment(seasonA: string, seasonB: string) {
  const r = await db.execute<{ base: number; returned: number }>(sql`
    with a as (select distinct r.participant_id from registrations r join offers o on o.id = r.offer_id where o.season_id = ${seasonA} and r.status = 'CONFIRMED'),
         b as (select distinct r.participant_id from registrations r join offers o on o.id = r.offer_id where o.season_id = ${seasonB} and r.status = 'CONFIRMED')
    select (select count(*) from a)::int as base, (select count(*) from a where participant_id in (select participant_id from b))::int as returned`);
  return r.rows[0];
}

// ───────── Classement des offres et comparaison avec une période de référence ─────────
export function shiftYear(d: string, years = -1) {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate(); // 29 février → 28
  return `${y + years}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}
export function referencePeriod(p: Period): Period {
  return { from: shiftYear(p.from), to: shiftYear(p.to) };
}

DEFINITIONS.ranking = "Offres classées par nombre d'inscriptions confirmées sur la période (date de confirmation), avec le montant engagé et la même mesure sur la période de référence.";
DEFINITIONS.activeClients = "Client = foyer. Actif à une date : au moins une inscription confirmée dans les 12 mois précédant cette date.";
DEFINITIONS.lostClients = "Perdu : actif à la même date un an plus tôt, mais plus actif à la date choisie.";
DEFINITIONS.newClients = "Nouveau : actif à la date choisie, mais pas un an plus tôt.";

type RankRow = { offer_id: string; offer: string; rubrique: string; registrations: number; participants: number; amount: number };
async function rankingRaw(p: Period) {
  const r = await db.execute<RankRow>(sql`
    select o.id as offer_id, o.title as offer,
      coalesce(o.category, case when o.sport = 'PADEL' then 'padel' when o.kind = 'CAMP' then 'stages' else 'tennis' end) as rubrique,
      count(r.id)::int as registrations, count(distinct r.participant_id)::int as participants, coalesce(sum(r.total_cents), 0)::int as amount
    from registrations r join offers o on o.id = r.offer_id
    where r.status = 'CONFIRMED' and (r.confirmed_at at time zone 'Europe/Paris')::date between ${p.from} and ${p.to}
    group by o.id, o.title, o.category, o.sport, o.kind`);
  return r.rows;
}

/** Hiérarchie des offres (plus vendues → moins vendues) avec comparaison à la période de référence. */
export async function offerRanking(p: Period, ref: Period) {
  const [cur, prev] = await Promise.all([rankingRaw(p), rankingRaw(ref)]);
  const offers = await db.execute<{ id: string; title: string; status: string }>(sql`select id, title, status::text from offers where status = 'PUBLISHED' or id in (select offer_id from registrations)`);
  const rows = offers.rows.map((o) => {
    const c = cur.find((x) => x.offer_id === o.id);
    const r = prev.find((x) => x.offer_id === o.id);
    return {
      offerId: o.id, offer: o.title, rubrique: c?.rubrique ?? r?.rubrique ?? "",
      registrations: c?.registrations ?? 0, participants: c?.participants ?? 0, amount: c?.amount ?? 0,
      refRegistrations: r?.registrations ?? 0, refAmount: r?.amount ?? 0,
    };
  });
  return rows.sort((a, b) => b.registrations - a.registrations || b.amount - a.amount || a.offer.localeCompare(b.offer, "fr"));
}

async function activeHouseholds(date: string) {
  const r = await db.execute<{ household_id: string }>(sql`
    select distinct household_id from registrations
    where status = 'CONFIRMED' and (confirmed_at at time zone 'Europe/Paris')::date > (${date}::date - interval '12 months')::date
      and (confirmed_at at time zone 'Europe/Paris')::date <= ${date}::date`);
  return new Set(r.rows.map((x) => x.household_id));
}

/** Clients actifs, nouveaux, fidélisés et perdus à une date, comparés à la même date un an plus tôt. */
export async function clientsAt(date: string) {
  const ref = shiftYear(date);
  const [now, before] = await Promise.all([activeHouseholds(date), activeHouseholds(ref)]);
  const retained = [...now].filter((h) => before.has(h));
  const lost = [...before].filter((h) => !now.has(h));
  return {
    date, refDate: ref,
    active: now.size, activeRef: before.size,
    newClients: now.size - retained.length, retained: retained.length, lost: lost.length,
    retentionRate: before.size ? Math.round((retained.length / before.size) * 100) : null,
    lostIds: lost,
  };
}
