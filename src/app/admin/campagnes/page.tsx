import { redirect } from "next/navigation";
import { desc, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { Notice, PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { CATEGORIES, CATEGORY_ORDER } from "@/lib/catalog";
import { addDays, formatDate, todayParis } from "@/lib/dates";
import { HttpError } from "@/lib/errors";
import { formatEuros } from "@/lib/money";
import { campaignUrl, reenrollmentAudience, sendReenrollment, type Audience } from "@/lib/reenrollment";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campagnes et réinscriptions" };

const re = /^\d{4}-\d{2}-\d{2}$/;
const slug = (v: string) => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

async function createLink(fd: FormData) {
  "use server";
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const name = String(fd.get("name") ?? "").trim();
  const code = slug(String(fd.get("code") ?? "") || name);
  if (!code) redirect("/admin/campagnes?erreur=Nom+requis");
  const channel = String(fd.get("channel") ?? "") || null;
  const [c] = await db.insert(schema.campaigns).values({ code, name: name || code, channel }).onConflictDoNothing().returning();
  if (!c) redirect(`/admin/campagnes?erreur=${encodeURIComponent("Ce code existe déjà")}`);
  await audit(db, { actorId: ctx.user.id, action: "campaign.create", entity: "campaign", entityId: code, after: { channel } });
  redirect(`/admin/campagnes?ok=${encodeURIComponent("Lien créé : copiez-le dans votre publication.")}`);
}

function audienceFrom(fd: FormData | Record<string, string | undefined>): Audience {
  const g = (k: string) => (fd instanceof FormData ? String(fd.get(k) ?? "") : fd[k] ?? "");
  const today = todayParis();
  return {
    from: re.test(g("from")) ? g("from") : addDays(today, -365),
    to: re.test(g("to")) ? g("to") : today,
    excludeSince: re.test(g("since")) ? g("since") : null,
    onlyMarketing: g("onlyMarketing") !== "non",
    category: ["tennis", "stages", "padel"].includes(g("cat")) ? g("cat") : null,
  };
}

async function send(fd: FormData) {
  "use server";
  const ctx = await requireStaff(["ADMIN"]);
  if (fd.get("confirm") !== "on") redirect(`/admin/campagnes?erreur=${encodeURIComponent("Cochez la case de confirmation avant l'envoi.")}#reinscriptions`);
  let msg = "";
  try {
    const r = await sendReenrollment({ audience: audienceFrom(fd), campaignCode: String(fd.get("code") ?? ""), campaignName: String(fd.get("name") ?? ""),
      subject: String(fd.get("subject") ?? ""), message: String(fd.get("message") ?? ""), actorId: ctx.user.id });
    msg = `${r.queued} email(s) programmé(s) sur ${r.audience} famille(s) (les familles déjà contactées pour cette campagne sont ignorées).`;
  } catch (e) {
    if (e instanceof HttpError) redirect(`/admin/campagnes?erreur=${encodeURIComponent(e.message)}#reinscriptions`);
    throw e;
  }
  redirect(`/admin/campagnes?ok=${encodeURIComponent(msg)}`);
}

export default async function Campaigns({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR"]);
  const sp = await searchParams;
  const stats = await db.execute<{ id: string; code: string; name: string; channel: string | null; created_at: Date; regs: number; amount: number; emails: number }>(sql`
    select c.id, c.code, c.name, c.channel, c.created_at,
      (select count(*) from registrations r where r.campaign_id = c.id and r.status = 'CONFIRMED')::int as regs,
      (select coalesce(sum(r.total_cents), 0) from registrations r where r.campaign_id = c.id and r.status = 'CONFIRMED')::int as amount,
      (select count(*) from email_messages e where e.dedupe_key like 'reinscription:' || c.code || ':%')::int as emails
    from campaigns c order by c.created_at desc`);
  const a = audienceFrom(sp);
  const preview = sp.apercu ? await reenrollmentAudience(a) : null;
  const year = Number(todayParis().slice(0, 4));
  const defCode = sp.code ?? `reinscription-${year}-${year + 1}`;
  void desc;

  return (
    <>
      <PageTitle sub="Suivez d'où viennent les inscriptions : liens pour vos publications sponsorisées, affiches, QR codes, et relance des familles en fin de saison.">Campagnes et réinscriptions</PageTitle>
      <Flash sp={sp} />

      <section className="card mb-6 overflow-x-auto" aria-labelledby="h-c">
        <h2 id="h-c" className="font-heading text-2xl font-bold mb-3">Vos liens de campagne</h2>
        {stats.rows.length === 0 ? <p className="hint">Aucune campagne pour l&apos;instant.</p> : (
          <table className="table">
            <thead><tr><th>Campagne</th><th>Canal</th><th>Lien</th><th>Inscriptions</th><th>Montant</th><th>QR</th></tr></thead>
            <tbody>{stats.rows.map((c) => (
              <tr key={c.id}>
                <td className="font-semibold">{c.name}<span className="block hint">créée le {formatDate(new Date(c.created_at).toISOString().slice(0, 10))}{c.emails ? ` · ${c.emails} email(s)` : ""}</span></td>
                <td>{c.channel ?? "—"}</td>
                <td><code className="text-xs break-all">{campaignUrl(c.code, null)}</code></td>
                <td className="font-semibold">{c.regs}</td><td>{formatEuros(c.amount)}</td>
                <td className="whitespace-nowrap"><a className="underline text-sm" href={`/api/admin/qr?c=${c.code}&format=png`} download>PNG</a> · <a className="underline text-sm" href={`/api/admin/qr?c=${c.code}&format=svg`} download>SVG</a></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <form action={createLink} className="mt-4 grid sm:grid-cols-4 gap-3 items-end">
          <div><label htmlFor="cname" className="label">Nom</label><input id="cname" name="name" required className="input" placeholder="Pub Instagram stages Noël" /></div>
          <div><label htmlFor="ccode" className="label">Code (facultatif)</label><input id="ccode" name="code" className="input" placeholder="insta-noel" /></div>
          <div><label htmlFor="cchan" className="label">Canal</label><select id="cchan" name="channel" className="input"><option>Publication sponsorisée</option><option>Instagram</option><option>Facebook</option><option>Affiche / flyer</option><option>Email</option><option>Autre</option></select></div>
          <button className="btn-primary">Créer le lien</button>
        </form>
        <p className="hint mt-2">Collez le lien dans votre publicité. Pour viser une rubrique, ajoutez <code>offres?cat=stages&amp;</code> avant <code>c=</code>. Les publicités Meta qui ajoutent <code>utm_campaign=code</code> sont aussi reconnues.</p>
      </section>

      <section id="reinscriptions" className="card space-y-4" aria-labelledby="h-r">
        <h2 id="h-r" className="font-heading text-2xl font-bold">Envoyer le lien de réinscription</h2>
        <form method="get" className="grid sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <input type="hidden" name="apercu" value="1" />
          <div><label htmlFor="from" className="label">Inscrits entre le</label><input id="from" name="from" type="date" defaultValue={a.from} className="input" /></div>
          <div><label htmlFor="to" className="label">et le</label><input id="to" name="to" type="date" defaultValue={a.to} className="input" /></div>
          <div><label htmlFor="since" className="label">Pas encore réinscrits depuis le</label><input id="since" name="since" type="date" defaultValue={a.excludeSince ?? ""} className="input" /></div>
          <div><label htmlFor="cat" className="label">Rubrique</label><select id="cat" name="cat" defaultValue={a.category ?? ""} className="input"><option value="">Toutes</option>{CATEGORY_ORDER.map((k) => <option key={k} value={k}>{CATEGORIES[k].label}</option>)}</select></div>
          <div><label htmlFor="om" className="label">Destinataires</label><select id="om" name="onlyMarketing" defaultValue={a.onlyMarketing ? "oui" : "non"} className="input"><option value="oui">Ayant accepté les actualités</option><option value="non">Tous les clients</option></select></div>
          <button className="btn-secondary">Voir les familles</button>
        </form>
        {preview && (
          <>
            <p className="font-semibold">{preview.length} famille(s) concernée(s).</p>
            {preview.length > 0 && <details><summary className="cursor-pointer text-sm underline">Voir la liste</summary><ul className="text-sm mt-2 max-h-64 overflow-y-auto">{preview.map((r) => <li key={r.household_id}>{r.contact} — {r.email} — {r.participants} ({r.offres})</li>)}</ul></details>}
            {!a.onlyMarketing && <Notice tone="warning" title="Tous les clients">Vous contactez aussi des familles qui n&apos;ont pas coché « recevoir les actualités ». Limitez le message à la réinscription aux activités suivies ; chaque email permet de refuser les prochains envois.</Notice>}
            {ctx.user.staffRole === "ADMIN" && preview.length > 0 && (
              <form action={send} className="space-y-3 border-t border-club-ice pt-4">
                {Object.entries({ from: a.from, to: a.to, since: a.excludeSince ?? "", cat: a.category ?? "", onlyMarketing: a.onlyMarketing ? "oui" : "non" }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div><label htmlFor="rname" className="label">Nom de la campagne</label><input id="rname" name="name" defaultValue={`Réinscriptions ${year}-${year + 1}`} className="input" /></div>
                  <div><label htmlFor="rcode" className="label">Code (suivi des inscriptions)</label><input id="rcode" name="code" defaultValue={defCode} className="input" /></div>
                </div>
                <div><label htmlFor="subject" className="label">Objet</label><input id="subject" name="subject" defaultValue={`Les réinscriptions ${year}-${year + 1} sont ouvertes aux Acacias`} className="input" /></div>
                <div><label htmlFor="message" className="label">Message</label>
                  <textarea id="message" name="message" rows={5} className="input" defaultValue={`Bonjour {contact},\n\nMerci pour cette saison aux Acacias avec {prenoms}. Les réinscriptions pour la saison prochaine sont ouvertes : réservez votre place en quelques clics.\n\nÀ très vite sur les courts !`} />
                  <p className="hint mt-1"><code>{"{contact}"}</code> et <code>{"{prenoms}"}</code> sont remplacés automatiquement. Le bouton « Je me réinscris » mène au catalogue{a.category ? ` (${CATEGORIES[a.category as keyof typeof CATEGORIES].label})` : ""}.</p>
                </div>
                <label className="flex items-start gap-3"><input type="checkbox" name="confirm" className="mt-1 h-5 w-5" /> <span>Je confirme l&apos;envoi à {preview.length} famille(s).</span></label>
                <button className="btn-primary">Envoyer</button>
              </form>
            )}
          </>
        )}
      </section>
    </>
  );
}
