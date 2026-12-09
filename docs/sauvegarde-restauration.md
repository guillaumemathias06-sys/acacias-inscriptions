# Sauvegarde et restauration

## Sauvegarde
- Activer les sauvegardes automatiques + PITR de l'hébergeur PostgreSQL (région UE).
- En complément, quotidiennement : `DATABASE_URL=… npm run backup /chemin/sauvegardes` (pg_dump format custom, vérifié par `pg_restore --list`). Conserver hors du serveur (stockage chiffré UE), rotation 30 jours + 12 mensuelles.

## Restauration (testée sur une base vide)
```bash
createdb acacias_restore
pg_restore --clean --if-exists --no-owner --dbname="postgresql://…/acacias_restore" acacias-AAAAMMJJ.dump
DATABASE_URL=postgresql://…/acacias_restore npm run db:migrate   # applique d'éventuelles migrations plus récentes
```
Puis pointer `DATABASE_URL` vers la base restaurée et redémarrer application et worker.

## Après restauration
Les paiements Stripe postérieurs à la sauvegarde sont rejoués : renvoyer les événements depuis le tableau de bord Stripe (Webhooks → événements → Renvoyer). Le traitement est idempotent.

## Surveillance
Brancher un outil de suivi d'erreurs (ex. Sentry, région UE) sur les journaux applicatifs et du worker ; alerter si la table `jobs` contient des tâches `failed` ou si `integration_events` contient des événements `failed`.
