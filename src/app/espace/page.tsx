import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, PageTitle, StatusBadge } from "@/components/ui";
import { accessibleHouseholdIds, getSession } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { formatEuros } from "@/lib/money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mon espace" };

export default async function FamilySpace() {
  const ctx = await getSession();
  const hh = await accessibleHouseholdIds(ctx);
  if (!ctx || hh.length === 0) {
    return (
      <div className="max-w-lg mx-auto card text-center space-y-4">
        <h1 className="font-heading text-2xl font-bold">Mon espace famille</h1>
        <p>Retrouvez vos inscriptions, règlements, reçus et documents.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/compte/connexion?suite=/espace" className="btn-primary">Se connecter</Link>
          <Link href="/compte/inscription" className="btn-secondary">Créer un compte</Link>
        </div>
      </div>
    );
  }
  const participants = await db.select().from(schema.participants).where(inArray(schema.participants.householdId, hh));
  const regs = await db.select({ r: schema.registrations, o: schema.offers, v: schema.offerVariants }).from(schema.registrations)
    .innerJoin(schema.offers, eq(schema.offers.id, schema.registrations.offerId))
    .innerJoin(schema.offerVariants, eq(schema.offerVariants.id, schema.registrations.variantId))
    .where(inArray(schema.registrations.householdId, hh)).orderBy(desc(schema.registrations.createdAt));
  const lic = participants.length ? await db.select().from(schema.licenceRecords).where(inArray(schema.licenceRecords.participantId, participants.map((p) => p.id))) : [];
  return (
    <>
      <PageTitle sub={ctx.scopeHouseholdId ? "Accès temporaire lié à un lien reçu par email. Connectez-vous pour retrouver tous vos dossiers." : ctx.user.email}>Mon espace famille</PageTitle>
      {ctx.scopeHouseholdId && <div className="mb-6"><Notice tone="info" title="Session limitée">Vous voyez uniquement les dossiers créés lors de cette visite. <Link className="underline" href="/compte/connexion">Se connecter</Link></Notice></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <section className="card" aria-labelledby="h-participants">
          <h2 id="h-participants" className="font-heading text-xl font-bold mb-3">Participants</h2>
          <ul className="space-y-3">
            {participants.map((p) => {
              const l = lic.filter((x) => x.participantId === p.id).at(-1);
              return (
                <li key={p.id} className="rounded-xl border border-club-surface2 p-3">
                  <p className="font-semibold">{p.firstName} {p.lastName}</p>
                  <p className="hint">Né(e) le {formatDate(p.birthDate)}</p>
                  {l && <p className="text-sm mt-1">Licence : <StatusBadge status={l.status} /></p>}
                </li>
              );
            })}
          </ul>
          <Link href="/offres" className="btn-secondary btn-sm mt-4">Nouvelle inscription</Link>
        </section>
        <section className="card" aria-labelledby="h-regs">
          <h2 id="h-regs" className="font-heading text-xl font-bold mb-3">Inscriptions</h2>
          {regs.length === 0 ? <p className="hint">Aucune inscription.</p> : (
            <ul className="divide-y divide-club-ice">
              {regs.map(({ r, o, v }) => {
                const p = participants.find((x) => x.id === r.participantId)!;
                return (
                  <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <Link href={`/espace/inscriptions/${r.id}`} className="font-semibold hover:underline">{o.title} — {v.label}</Link>
                      <p className="hint">{p.firstName} · {r.reference} · {formatEuros(r.totalCents)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2"><StatusBadge status={r.status} />{r.status !== "TO_PLACE" && r.status !== "WAITLIST" && <StatusBadge status={r.financialStatus} />}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      <div className="mt-8 flex flex-wrap gap-2">
        <Link href="/espace/compte" className="btn-secondary btn-sm">Mon compte (mot de passe)</Link>
        <form action="/compte/deconnexion" method="post"><button className="btn-secondary btn-sm">Se déconnecter</button></form>
      </div>
    </>
  );
}
