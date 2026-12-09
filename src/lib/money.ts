// Tous les montants sont des entiers en centimes.
export function formatEuros(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return "À renseigner";
  const s = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
  return s.replace(/ | /g, " ");
}

/** Répartit un total en n échéances entières. La dernière absorbe l'arrondi : somme exacte garantie. */
export function splitInstallments(totalCents: number, count: number): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) throw new Error("Total invalide");
  if (!Number.isInteger(count) || count < 1) throw new Error("Nombre d'échéances invalide");
  const base = Math.floor(totalCents / count);
  const parts = Array.from({ length: count }, () => base);
  parts[count - 1] = totalCents - base * (count - 1);
  return parts;
}

export function parseEurosToCents(input: string): number | null {
  const t = input.trim().replace(/\s|€/g, "").replace(",", ".");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error(`Montant invalide : ${input}`);
  const [e, c = ""] = t.split(".");
  return Number(e) * 100 + Number((c + "00").slice(0, 2));
}
