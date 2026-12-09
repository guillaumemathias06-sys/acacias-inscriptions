import Image from "next/image";

/**
 * Composant Logo unique : remplacer /public/logo-acacias.png (ou LOGO_SRC) suffit.
 * Proportions conservées (carré 1:1 pour le fichier fourni). Sans fichier : texte « Les Acacias ».
 */
const LOGO_SRC: string | null = "/logo-acacias.png";
const LOGO_RATIO = 1; // largeur / hauteur du fichier fourni

export function Logo({ size = 56, withText = false }: { size?: number; withText?: boolean }) {
  if (!LOGO_SRC) return <span className="font-heading text-xl font-bold text-club-ink">Les Acacias</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <Image src={LOGO_SRC} alt="Les Acacias — Tennis Club" width={Math.round(size * LOGO_RATIO)} height={size} priority style={{ width: size * LOGO_RATIO, height: "auto" }} />
      {withText && <span className="font-heading text-lg font-bold leading-tight text-club-ink">Les Acacias<span className="block text-xs font-medium text-club-muted">Inscriptions</span></span>}
    </span>
  );
}
