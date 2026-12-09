# Inscriptions — Tennis Club Les Acacias

Application d'inscription (écoles de tennis et de padel, Duo, stages, Kids Club) avec paiement comptant ou échéancier, espace famille, administration et indicateurs.

**État livré : version de test.** Paiements simulés, emails non envoyés (conservés dans l'administration), catalogue importé **en brouillon**. Rien n'est ouvert au public ni encaissé avant la configuration listée dans [`docs/a-valider.md`](docs/a-valider.md).

## Stack

Next.js 15 (App Router) · TypeScript · PostgreSQL · Drizzle ORM (migrations SQL versionnées) · Tailwind (variables de marque) · Stripe Checkout + PaymentIntents · SMTP (nodemailer) · Vitest.

Drizzle a été retenu à la place de Prisma (« ou équivalent » dans le brief) : 100 % TypeScript, sans binaire à télécharger, migrations SQL lisibles.

## Installation

```bash
npm ci
cp .env.example .env          # compléter APP_SECRET, DATABASE_URL…
npm run db:migrate            # crée le schéma
npm run db:seed               # catalogue du site, en brouillon (idempotent)
npm run admin:create -- vous@club.fr   # affiche un lien de connexion à usage unique
npm run build && npm start    # http://localhost:3000
npm run worker                # dans un second processus (tâches planifiées)
```

Données de démonstration (facultatif, jamais en production) : `npm run db:demo` publie 5 offres sur une saison « DÉMO » fictive.

## Services à configurer

| Service | Réglage |
|---|---|
| PostgreSQL | Région UE, sauvegardes automatiques + `npm run backup` (voir `docs/sauvegarde-restauration.md`) |
| Stripe | Clés `sk_test_…` d'abord. Webhook → `https://VOTRE_DOMAINE/api/stripe/webhook`, événements : `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`. Copier le secret dans `STRIPE_WEBHOOK_SECRET`. Test local : `stripe listen --forward-to localhost:3000/api/stripe/webhook`. |
| Emails | `EMAIL_PROVIDER=smtp` + `SMTP_URL` (prestataire UE). Garder `outbox` en test : aucun message réel. |
| Tâches | `npm run worker` en continu **ou** un cron toutes les 1–5 min : `curl -X POST -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/cron/tick` |
| Stockage de documents | Non utilisé en V1 (aucun téléversement). À prévoir en stockage privé UE si des documents sont ajoutés. |

## Règles critiques implémentées

- Prix calculés côté serveur en centimes ; instantané figé (offre, tarif, licence, options, conditions, échéancier) à la commande ; versions de prix datées.
- Stage : paiement unique imposé côté serveur (`INSTALLMENTS_FORBIDDEN`) et Stripe limité à la carte (aucun moyen différé).
- Échéancier fini : somme exacte, arrondi sur la dernière échéance ; 1re échéance avec consentement `off_session` + authentification forte ; échéances suivantes prélevées par le worker (clé d'idempotence par tentative) ; échec → statut impayé, email, lien de régularisation, **pas** d'annulation automatique.
- Capacité : une place = un participant × une séance datée. Verrou `FOR UPDATE` sur les séances : la dernière place n'est attribuée qu'une fois ; semaine et journée partagent le même stock.
- Confirmation uniquement par webhook signé (ou simulation / saisie manuelle justifiée) ; webhooks idempotents (événement unique + `payment_intent` unique) ; paiement tardif sans place → exception club, jamais de surinscription.
- Familles cloisonnées : chaque lecture passe par le foyer ; connaître un email ne donne aucun accès ; lien magique à usage unique (confirmation par bouton) ; session « invitée » limitée au foyer créé.
- Admin : rôles (administrateur, gestion, entraîneur, lecture financière), lien email + TOTP obligatoire, contrôles serveur sur chaque page et action, journal d'audit.

## Tests

```bash
createdb acacias_test        # base dédiée (vidée à chaque exécution)
npm test
```

20 tests sur PostgreSQL réel couvrent les 14 premiers scénarios du brief (§10) + placement, liste d'attente, encaissement manuel. Un parcours navigateur complet (mobile 360 px et admin) a été exécuté avec Playwright. Le point 15 (accessibilité) a été vérifié manuellement : libellés, focus visible, erreurs avec icône + texte, zones tactiles ≥ 44 px, réduction des animations ; un audit avec lecteur d'écran reste recommandé.

## Documentation

- [`docs/guide-administrateur.md`](docs/guide-administrateur.md)
- [`docs/indicateurs.md`](docs/indicateurs.md) — dictionnaire des indicateurs
- [`docs/sauvegarde-restauration.md`](docs/sauvegarde-restauration.md)
- [`docs/a-valider.md`](docs/a-valider.md) — paramètres restant à valider
- [`docs/architecture.md`](docs/architecture.md)
