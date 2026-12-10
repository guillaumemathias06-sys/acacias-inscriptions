import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "./audit";
import { queueEmail } from "./email";
import { config } from "./env";
import { HttpError } from "./errors";

export type Audience = { from: string; to: string; excludeSince: string | null; onlyMarketing: boolean; category: string | null };

/**
 * Foyers à relancer : au moins une inscription confirmée sur la période choisie (ex. saison passée),
 * sans nouvelle inscription depuis la date d'exclusion (ex. ouverture de la nouvelle saison).
 */
export async function reenrollmentAudience(a: Audience) {
  const r = await db.execute<{ household_id: string; email: string | null; contact: string | null; participants: string | null; offres: string | null; marketing: boolean | null }>(sql`
    with clients as (
      select r.household_id, string_agg(distinct p.first_name, ', ') as participants, string_agg(distinct o.title, ', ') as offres
      from registrations r join participants p on p.id = r.participant_id join offers o on o.id = r.offer_id
      where r.status = 'CONFIRMED' and (r.confirmed_at at time zone 'Europe/Paris')::date between ${a.from} and ${a.to}
        and (${a.category ?? ""} = '' or coalesce(o.category, case when o.sport = 'PADEL' then 'padel' when o.kind = 'CAMP' then 'stages' else 'tennis' end) = ${a.category ?? ""})
      group by r.household_id)
    select c.household_id, c.participants, c.offres,
      coalesce(g.email, (select p.email from participants p where p.household_id = c.household_id and p.email is not null limit 1),
               (select u.email from household_memberships m join users u on u.id = m.user_id where m.household_id = c.household_id limit 1)) as email,
      coalesce(g.first_name || ' ' || g.last_name, (select p.first_name || ' ' || p.last_name from participants p where p.household_id = c.household_id limit 1)) as contact,
      (select cs.granted from consents cs join registrations r2 on r2.id = cs.registration_id
        where r2.household_id = c.household_id and cs.kind = 'marketing' order by cs.at desc limit 1) as marketing
    from clients c
    left join lateral (select * from guardianships g where g.household_id = c.household_id and g.is_primary order by g.created_at desc limit 1) g on true
    where (${a.excludeSince ?? ""} = '' or not exists (
      select 1 from registrations r3 where r3.household_id = c.household_id and r3.status <> 'CANCELLED' and (r3.created_at at time zone 'Europe/Paris')::date >= ${a.excludeSince ?? "1900-01-01"}::date))
    order by contact`);
  return r.rows.filter((x) => x.email && (!a.onlyMarketing || x.marketing === true));
}

export function campaignUrl(code: string, category: string | null) {
  return `${config.appUrl}/${category ? `offres?cat=${category}&` : "?"}c=${encodeURIComponent(code)}`;
}

/** Envoie le lien de réinscription (un email par foyer, jamais deux fois pour la même campagne). */
export async function sendReenrollment(opts: { audience: Audience; campaignCode: string; campaignName: string; subject: string; message: string; actorId: string }) {
  const code = opts.campaignCode.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-|-$/g, "");
  if (!code) throw new HttpError(422, "Code de campagne requis.");
  if (!opts.subject.trim() || !opts.message.trim()) throw new HttpError(422, "Objet et message requis.");
  const rows = await reenrollmentAudience(opts.audience);
  const url = campaignUrl(code, opts.audience.category);
  let queued = 0;
  await db.transaction(async (tx) => {
    await tx.insert(schema.campaigns).values({ code, name: opts.campaignName || code, channel: "email-reinscription" }).onConflictDoNothing();
    for (const r of rows) {
      const e = await queueEmail(tx, { to: r.email!, template: "reenrollment", dedupeKey: `reinscription:${code}:${r.household_id}`,
        data: { subject: opts.subject, message: opts.message.replace(/\{prenoms\}/g, r.participants ?? "").replace(/\{contact\}/g, r.contact ?? ""), url } });
      if (e) queued++;
    }
    await audit(tx, { actorId: opts.actorId, action: "campaign.reenrollment_send", entity: "campaign", entityId: code, after: { audience: rows.length, queued, ...opts.audience } });
  });
  return { audience: rows.length, queued, url };
}
