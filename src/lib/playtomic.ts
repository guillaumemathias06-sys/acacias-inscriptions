/**
 * Adaptateur Playtomic — DÉSACTIVÉ tant que l'accès n'est pas configuré (PLAYTOMIC_API_KEY…).
 * L'API Playtomic documentée est en lecture (réservations, paiements). Elle ne crée pas
 * d'inscriptions Academy : cet adaptateur ne fait donc qu'importer des références externes
 * (table external_references) pour éviter de compter deux fois une recette entre systèmes.
 * Aucun rapprochement automatique enfant ↔ parent payeur sur la seule adresse email.
 * Aucun secret n'est exposé au navigateur.
 */
export const playtomic = {
  enabled: Boolean(process.env.PLAYTOMIC_API_KEY && process.env.PLAYTOMIC_TENANT_ID),
  status() {
    return this.enabled
      ? "Configuré (lecture seule) — synchronisation à implémenter selon l'accès accordé."
      : "Désactivé : accès API non configuré.";
  },
  async importPayments(): Promise<never> {
    throw new Error("Adaptateur Playtomic non activé. Aucune synchronisation fictive n'est effectuée.");
  },
};
