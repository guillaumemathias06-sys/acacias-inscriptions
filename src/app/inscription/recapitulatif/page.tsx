import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Notice, StatusBadge } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { registrationForViewer } from "@/lib/access";
import { config } from "@/lib/env";
import { HttpError } from "@/lib/errors";
import { formatEuros } from "@/lib/money";
import { computeQuote } from "@/lib/pricing";
import { joinWaitlist, reserveForOfflinePayment } from "@/lib/registration";

export const dynamic = "force-dynamic";
export const metadata = { title: "Récapitulatif" };

const parseIds = (raw: string | undefined) => (raw ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 8);

async function loadAll(ids: string[]) {
  const ctx = await getSession();
  const out = [];
  for (const id of ids) {
    const reg = await registrationForViewer(ctx, id);
    if (!reg) continue;
    const [offer] = await db.select().from(schema.offers).where(eq(schema.offers.id, reg.offerId));
    const [variant] = await db.select().from(schema.offerVariants).where(eq(schema.offerVariants.id, reg.variantId));
    const [p] = await db.select().from(schema.participants).where(eq(schema.participants.id, reg.participantId));
    const [lic] = await db.select().from(schema.licenceRecords).where(eq(schema.licenceRecords.registrationId, reg.id));
    let total: number | null = reg.totalCents;
    let error: string | null = null;
    if (reg.status === "DRAFT") {
      try {
        total = (await computeQuote(db, { offer, variant, birthDate: p.birthDate, dayCount: reg.selectedDates.length, optionCodes: reg.optionCodes,
          licenceDeclaration: lic?.declaration ?? null, licenceWanted: (lic?.feeCents ?? 0) > 0, paymentMode: "SINGLE" })).totalCents;
      } catch (e) { error = e instanceof Error ? e.message : "Tarif indisponible"; }
    }
    out.push({ reg, offer, variant, p, total, error, pendingLicence: lic?.declaration === "UNKNOWN" });
  }
  return out;
}

/** Réserve toutes les places de l'envoi en une fois (règlement au club tant que le paiement en ligne n'est pas activé). */
async function reserveAll(formData: FormData) {
  "use server";
  const ids = parseIds(String(formData.get("ids")));
  const rows = await loadAll(ids);
  const full: string[] = [];
  for (const r of rows) {
    if (r.reg.status !== "DRAFT") continue;
    try {
      const res = await reserveForOfflinePayment(r.reg.id);
      if (res.full) { await joinWaitlist(r.reg.id); full.push(r.p.firstName); }
    } catch (e) {
      if (e instanceof HttpError) redirect(`/inscription/recapitulatif?ids=${ids.join(",")}&erreur=${encodeURIComponent(`${r.p.firstName} : ${e.message}`)}`);
      throw e;
    }
  }
  redirect(`/inscription/recapitulatif?ids=${ids.join(",")}&ok=1${full.length ? `&attente=${encodeURIComponent(full.join(", "))}` : ""}`);
}

export default async function Recap({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ids = parseIds(sp.ids);
  const rows = await loadAll(ids);
  if (rows.length === 0) redirect("/espace");
  const request = rows.every((r) => r.reg.status === "TO_PLACE");
  const drafts = rows.filter((r) => r.reg.status === "DRAFT");
  const sum = drafts.every((r) => r.total !== null) ? drafts.reduce((s, r) => s + (r.total ?? 0), 0) : null;

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="font-heading text-3xl font-bold">{request ? "Demande envoyée" : sp.ok ? "Places réservées" : "Récapitulatif et règlement"}</h1>
      {request && <Notice tone="success" title={rows.length > 1 ? `${rows.length} demandes enregistrées` : "Demande enregistrée"}>La direction sportive vous proposera un groupe ; vous recevrez un email avec un lien pour valider. Aucun paiement n&apos;est demandé maintenant.</Notice>}
      {sp.ok && <Notice tone="success" title="C'est réservé">{config.offlinePaymentInstructions} Un email récapitulatif vous a été envoyé.</Notice>}
      {sp.attente && <Notice tone="warning" title={`Complet pour : ${sp.attente}`}>Inscription placée en liste d&apos;attente, sans paiement. Vous serez prévenu si une place se libère.</Notice>}
      {sp.erreur && <Notice tone="error" title="Réservation impossible">{sp.erreur}</Notice>}

      <div className="card">
        <ul className="divide-y divide-club-ice">
          {rows.map(({ reg, offer, variant, p, total, error, pendingLicence }) => (
            <li key={reg.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{p.firstName} {p.lastName}</p>
                <p className="hint">{offer.title} — {variant.label} · réf. {reg.reference}</p>
                {pendingLicence && <p className="hint">Licence à vérifier par le club avant facturation.</p>}
                {error && <p className="error-text">{error}</p>}
              </div>
              <div className="text-right">
                {!request && <p className="font-heading text-lg font-bold">{formatEuros(total)}</p>}
                {reg.status !== "DRAFT" && <StatusBadge status={reg.status} />}
              </div>
            </li>
          ))}
        </ul>
        {drafts.length > 0 && <p className="flex justify-between border-t border-club-sky pt-3 font-heading text-xl font-bold"><span>Total à régler</span><span>{formatEuros(sum)}</span></p>}
      </div>

      {drafts.length > 0 && config.paymentProvider === "none" && (
        <form action={reserveAll} className="card space-y-3">
          <input type="hidden" name="ids" value={ids.join(",")} />
          <h2 className="font-heading text-xl font-bold">Règlement</h2>
          <p>{config.offlinePaymentInstructions}</p>
          <p className="hint">{drafts.length > 1 ? "Les places sont réservées" : "La place est réservée"} {config.offlinePaymentDays} jours à partir de maintenant.</p>
          <button className="btn-primary w-full sm:w-auto">{drafts.length > 1 ? `Réserver les ${drafts.length} places` : "Réserver ma place"}</button>
        </form>
      )}
      {drafts.length > 0 && config.paymentProvider !== "none" && (
        <div className="card space-y-2">
          <h2 className="font-heading text-xl font-bold">Paiement</h2>
          <p className="hint">Un paiement par inscription.</p>
          {drafts.map((r) => <Link key={r.reg.id} href={`/inscription/${r.reg.id}/paiement`} className="btn-primary btn-sm mr-2">Payer pour {r.p.firstName}</Link>)}
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Link href="/espace" className="btn-secondary">Mon espace</Link>
        <Link href="/" className="btn-secondary">Autre inscription</Link>
      </div>
    </div>
  );
}
