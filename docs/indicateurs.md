# Dictionnaire des indicateurs

Montants en centimes dans l'API, en euros à l'écran. Fuseau : Europe/Paris. Période = dates incluses.

| Indicateur | Définition | Base de date |
|---|---|---|
| Participants uniques | Participants distincts avec ≥ 1 inscription confirmée | Date de confirmation (vente) |
| Familles uniques | Foyers distincts des inscriptions confirmées | Vente |
| Inscriptions | Inscriptions confirmées ; un Duo ou une formule 2 séances = 1 inscription | Vente |
| Commandé | Total des commandes engagées (montant figé) | Date de commande |
| Encaissé | Paiements réussis (carte, chèque, virement, espèces), hors remboursements | Date d'encaissement |
| Remboursé | Remboursements effectués | Date du remboursement |
| Reste à encaisser | Total engagé − encaissé net, inscriptions non annulées | Toutes périodes |
| Exigible à ce jour | Échéances non réglées dont la date ≤ aujourd'hui | Échéance |
| Échéances futures | Échéances planifiées > aujourd'hui | Échéance |
| En retard | Échéances échues depuis plus de `OVERDUE_GRACE_DAYS` ou en échec | Échéance |
| Commandé par catégorie | Lignes distinctes : écoles, stages, Kids Club, licences, options, frais | Commande |
| Remplissage | Places confirmées (+ réservées en cours de paiement) / capacité, prochaine séance | Activité |
| Présence réelle | Présences pointées / places confirmées, séances passées pointées | Activité |
| Provenance | Lien général, QR, campagne, saisie club, reprise | Vente |
| Réinscription | Part des participants confirmés en saison A aussi confirmés en saison B | Saisons |

L'encaissé n'est ni un chiffre d'affaires comptable ni une marge : coûts des entraîneurs, charges et régime fiscal ne sont pas intégrés.

API : `GET /api/v1/metrics?from=AAAA-MM-JJ&to=AAAA-MM-JJ` et `GET /api/v1/registrations` (pseudonymisé), en-tête `Authorization: Bearer API_READ_TOKEN`.
