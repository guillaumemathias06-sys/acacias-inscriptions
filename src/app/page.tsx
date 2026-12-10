import Link from "next/link";
import { PageTitle, Notice } from "@/components/ui";
import { CATEGORIES, CATEGORY_ORDER, offerCategory, publicOffers } from "@/lib/catalog";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ bienvenue?: string }> }) {
  const sp = await searchParams;
  const offers = await publicOffers({});
  const ctx = await getSession();
  return (
    <>
      <PageTitle sub="Choisissez une rubrique pour voir les offres et inscrire un ou plusieurs enfants en une seule fois.">Inscriptions Les Acacias</PageTitle>
      {sp.bienvenue && <div className="mb-6"><Notice tone="success" title="Votre compte est créé.">Choisissez une offre : vos coordonnées seront pré-remplies.</Notice></div>}
      <div className="grid gap-5 md:grid-cols-3">
        {CATEGORY_ORDER.map((k) => {
          const c = CATEGORIES[k];
          const n = offers.filter((o) => offerCategory(o) === k).length;
          return (
            <Link key={k} href={`/offres?cat=${k}`} className="group block rounded-3xl p-6 min-h-[200px] text-white shadow-md transition-transform hover:-translate-y-0.5 focus-visible:-translate-y-0.5" style={{ background: c.color }}>
              <span className="font-heading text-3xl font-bold block">{c.label}</span>
              <span className="mt-3 block text-white/95">{c.description}</span>
              <span className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 font-semibold" style={{ color: c.color }}>
                {n} offre{n > 1 ? "s" : ""} <span aria-hidden="true">→</span>
              </span>
            </Link>
          );
        })}
      </div>
      {!ctx && (
        <p className="mt-8 text-center text-club-muted">Déjà un compte ? <Link href="/compte/connexion" className="underline font-semibold">Se connecter</Link> pour retrouver vos coordonnées.</p>
      )}
    </>
  );
}
