# Architecture

- `src/db/schema.ts` : modèle (users, households, household_memberships, participants, guardianships, seasons, offers, offer_variants, price_versions, offer_options, payment_plan_options, licence_rates, groups, group_variants, activity_sessions, registrations, registration_components, group_memberships, seat_reservations, licence_records, waitlist_entries, orders, order_items, payment_plans, installments, payments, payment_allocations, refunds, attendance, consents, campaigns, audit_logs, integration_events, external_references, email_messages, jobs, legacy_requests). Migrations SQL dans `drizzle/`.
- `src/lib/` : logique métier testable sans Next (pricing, capacity, registration, payments/ledger, metrics…). `payments/provider.ts` isole Stripe et la simulation.
- Instants en `timestamptz` (UTC), affichés en Europe/Paris ; dates de naissance et de séance en `date` civile.
- Tâches persistantes (`jobs`, `FOR UPDATE SKIP LOCKED`, reprise avec délai croissant) : envoi d'emails, expiration des réservations, listes d'attente, prélèvements, retards, rappels.
- Sécurité : cookie de session `HttpOnly; SameSite=Lax; Secure` en production, jeton haché en base ; routes JSON vérifiant l'origine (CSRF) ; server actions protégées par le contrôle d'origine de Next ; limitation de débit persistante ; en-têtes de sécurité ; aucun secret côté client ; CSV protégés contre l'injection de formules.
- Playtomic : `src/lib/playtomic.ts`, désactivé, lecture seule, aucune synchronisation fictive.
