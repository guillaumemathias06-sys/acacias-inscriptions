# Paramètres restant à valider avant ouverture

## Juridique et commercial (rien n'a été inventé)
- [ ] Identité juridique du club (mentions légales, reçus, emails).
- [ ] Conditions d'inscription, politique d'annulation et de remboursement, par offre.
- [ ] Régime fiscal / TVA et besoin de factures (numérotation) en plus des reçus.
- [ ] Information de confidentialité : durées de conservation, destinataires, contact.
- [ ] Conséquences d'un impayé (aujourd'hui : relance + lien, aucune annulation automatique).
- [ ] Frais éventuels de paiement fractionné (aujourd'hui : 0 €).

## Saison et catalogue (importé en brouillon depuis le site, relevé du 9/12/2026)
- [ ] Saison : dates réelles, jours fériés, exclusions, date de référence pour l'âge.
- [ ] Critères d'âge / années de naissance par offre (années du site conservées en note, non appliquées).
- [ ] Créneaux, groupes, capacités maximales, entraîneurs ; fréquence des offres padel non précisée.
- [ ] Prix de la saison (les prix sont ceux affichés, pas une validation commerciale).
- [ ] « Au moins 28 séances » : contrôler avec le calendrier généré avant de l'annoncer.
- [ ] Échéanciers par école : nombre, dates.
- [ ] Kids Club : contrat (engagement 10 mois vs mensuel résiliable), activation.
- [ ] Stages : semaines ouvertes, âges par formule, coût de l'accueil dès 8 h 30, option repas (prix hebdo ; tarif journalier et éligibilité à renseigner), semaines raccourcies.
- [ ] Stage padel adultes : tarif, horaires (en « Être informé » d'ici là).

## Licences
- [ ] Règle d'âge de la saison fédérale, grille tennis et padel, compatibilités tennis/padel.
- [ ] Licence obligatoire / facultative / non applicable par offre (stages : non supposé).

## Technique
- [ ] Hébergement UE (application + PostgreSQL), domaine, HTTPS.
- [ ] Stripe : compte, clés test puis live, webhook, moyens de paiement (carte ; SEPA à décider).
- [ ] Prestataire email (domaine expéditeur, SPF/DKIM), `EMAIL_PROVIDER=smtp`.
- [ ] Worker ou cron, `CRON_SECRET`, `API_READ_TOKEN`, supervision des erreurs, sauvegardes.
- [ ] Comptes de l'équipe et rôles.
- [ ] Photos du club autorisées (aucune utilisée pour l'instant).

## Transition depuis stages.les-acacias-tennis-padel-foot.com/reserver
- [ ] Export des demandes existantes (si fourni et autorisé) → import, dédoublonnage, recontact.
- [ ] Recette complète du nouveau parcours, puis seulement remplacement du lien / redirection (aucune modification du site ou du DNS n'est faite par l'application).
