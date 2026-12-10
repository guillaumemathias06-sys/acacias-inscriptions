import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { Logo } from "@/components/Logo";
import { config } from "@/lib/env";
import { getSession } from "@/lib/auth";

export const metadata: Metadata = {
  title: { default: "Inscriptions — Tennis Club Les Acacias", template: "%s — Les Acacias" },
  description: "Écoles de tennis et de padel, stages et formules Duo du Tennis Club Les Acacias.",
  icons: { icon: "/logo-acacias.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2A5BE6" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getSession();
  const signedIn = !!ctx && !ctx.scopeHouseholdId;
  const testMode = config.paymentProvider === "simulation" || (config.paymentProvider === "stripe" && config.stripeSecretKey.startsWith("sk_test"));
  return (
    <html lang="fr">
      <body className="min-h-screen flex flex-col">
        <a href="#contenu" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 btn-primary">Aller au contenu</a>
        {testMode && (
          <div className="bg-[#FFF5E6] text-[color:var(--warning)] text-center text-sm font-semibold px-3 py-1.5 border-b border-[#F2C27A]" role="note">
            Version de test — aucun encaissement réel{config.paymentProvider === "simulation" ? " (paiements simulés)" : ""}.
          </div>
        )}
        <header className="bg-white/90 backdrop-blur border-b border-club-surface2">
          <div className="mx-auto max-w-6xl px-4 h-[72px] flex items-center justify-between gap-3">
            <Link href="/" aria-label="Accueil des inscriptions Les Acacias"><Logo size={48} withText /></Link>
            <nav aria-label="Navigation principale" className="flex items-center gap-1 sm:gap-2">
              <Link href="/offres" className="btn btn-sm hover:bg-club-ice text-club-ink">Offres</Link>
              {signedIn
                ? <Link href="/espace" className="btn-secondary btn-sm whitespace-nowrap">Mon espace</Link>
                : <Link href="/compte/connexion" className="btn-secondary btn-sm whitespace-nowrap">Se connecter</Link>}
            </nav>
          </div>
        </header>
        <main id="contenu" className="flex-1 mx-auto w-full max-w-6xl px-4 py-8">{children}</main>
        <footer className="border-t border-club-surface2 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-club-muted flex flex-wrap gap-x-6 gap-y-2 justify-between">
            <span>Tennis Club Les Acacias — inscriptions</span>
            <span className="flex flex-wrap gap-4">
              <Link href="/conditions" className="underline">Conditions d&apos;inscription</Link>
              <Link href="/confidentialite" className="underline">Confidentialité</Link>
              <Link href="/mentions-legales" className="underline">Mentions légales</Link>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
