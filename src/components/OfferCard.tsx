import Link from "next/link";
import { AUDIENCE_LABEL, CATEGORIES, KIND_LABEL, SPORT_LABEL, UNIT_LABEL, offerCategory } from "@/lib/catalog";
import { formatEuros } from "@/lib/money";

type Props = {
  offer: { slug: string; title: string; sport: string; kind: string; audience: string; summary: string | null; placementMode: string; allowInstallments: boolean; category: string | null };
  minPrice: { cents: number | null; unit: string; note: string | null } | null;
  formats: string[];
  remaining: number | null; // null = inconnu / sur demande
};

export function OfferCard({ offer, minPrice, formats, remaining }: Props) {
  const camp = offer.kind === "CAMP";
  const cat = CATEGORIES[offerCategory(offer as never)];
  return (
    <article className="card flex flex-col gap-3 border-t-[6px]" style={{ borderTopColor: cat.color }}>
      <div className="flex flex-wrap gap-2">
        <span className="chip" style={{ background: cat.soft, color: cat.color }}>{cat.short}</span>
        <span className="chip">{SPORT_LABEL[offer.sport]}</span>
        <span className="chip">{KIND_LABEL[offer.kind]}</span>
        <span className="chip">{AUDIENCE_LABEL[offer.audience]}</span>
      </div>
      <h2 className="font-heading text-2xl font-bold"><Link href={`/offres/${offer.slug}`} className="hover:underline">{offer.title}</Link></h2>
      {offer.summary && <p className="text-club-muted">{offer.summary}</p>}
      {formats.length > 0 && <ul className="text-sm text-club-ink list-disc pl-5">{formats.slice(0, 3).map((f) => <li key={f}>{f}</li>)}</ul>}
      <div className="mt-auto pt-2 flex items-end justify-between gap-3">
        <div>
          {minPrice ? (
            <>
              <p className="text-xs uppercase tracking-wide text-club-muted">{formats.length > 1 ? "À partir de" : "Prix"}</p>
              <p className="price">{formatEuros(minPrice.cents)}{minPrice.cents !== null && UNIT_LABEL[minPrice.unit] ? <span className="text-base font-semibold text-club-muted"> / {UNIT_LABEL[minPrice.unit]}</span> : null}</p>
              {minPrice.note && <p className="text-xs text-club-muted">{minPrice.note}</p>}
            </>
          ) : <p className="hint">Tarif à venir</p>}
          <p className="text-xs text-club-muted mt-1">
            {offer.placementMode === "INTEREST" ? "Dates à venir — sans paiement" : camp || !offer.allowInstallments ? "Paiement en une fois" : "Paiement comptant ou en plusieurs fois"}
          </p>
        </div>
        <div className="text-right">
          {offer.placementMode === "DIRECT" && remaining !== null && (
            <p className={`text-sm font-semibold ${remaining === 0 ? "text-[color:var(--danger)]" : "text-club-deep"}`}>
              {remaining === 0 ? "Complet — liste d'attente" : `${remaining} place${remaining > 1 ? "s" : ""} max. restante${remaining > 1 ? "s" : ""}`}
            </p>
          )}
          {offer.placementMode === "REQUEST" && <p className="text-sm text-club-muted">Groupe attribué par le club</p>}
          <Link href={`/offres/${offer.slug}`} className="btn btn-sm mt-2 text-white hover:opacity-90" style={{ background: cat.color }} aria-label={`Voir l'offre ${offer.title}`}>S&apos;inscrire</Link>
        </div>
      </div>
    </article>
  );
}
