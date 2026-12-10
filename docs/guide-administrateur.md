# Guide administrateur

## Connexion
`/admin/connexion` avec email et mot de passe. Première connexion ou oubli : « Première connexion ou mot de passe oublié » (lien valable 1 heure). Un administrateur ajoute les membres de l'équipe dans **Équipe** ; chacun crée ensuite son mot de passe par ce lien.

Rôles : **Administrateur** (tout) · **Gestion des inscriptions** (offres, placements, licences, annulations, sans remboursement ni encaissement) · **Entraîneur** (uniquement ses groupes : listes, contacts d'urgence, présences) · **Lecture financière** (tableau de bord, paiements, exports, sans modification).

## Ouvrir une saison
1. **Saisons & licences** : créer la saison (dates, date de référence pour l'âge, jours fériés/vacances exclus), compléter puis cocher « Validée » sur chaque ligne de la grille de licences.
2. **Offres** → une offre : rattacher la saison, critères d'âge, licence (obligatoire / facultative / non applicable), conditions et politique d'annulation, mode d'inscription :
   - *Inscription directe* : la famille choisit un créneau ouvert.
   - *Demande de placement* : la famille donne ses disponibilités, vous proposez le groupe (lien de validation et de paiement envoyé). Rien n'est débité avant.
   - *Être informé* : collecte de contacts sans paiement (stage padel adultes).
3. **Formules et tarifs** : vérifier chaque prix. Un changement crée une nouvelle version datée ; les dossiers engagés gardent leur prix.
4. **Échéanciers** (écoles) : nombre d'échéances et dates 2..n. Les stages sont toujours payés en une fois.
5. **Groupes** : capacité max, jour, horaires, entraîneur, formules vendues ; puis **Générer les séances** (hebdomadaire sur une période, ou dates précises pour un stage). Les dates exclues de la saison sont retirées.
6. **Publication** : le bouton reste grisé tant que la liste « points à compléter » n'est pas vide.
7. **Liens et QR codes** : copier le lien, télécharger le QR (SVG pour l'impression, PNG pour les réseaux), créer une campagne par support pour mesurer la provenance.

Supprimer : seulement un brouillon sans inscription. Sinon **Archiver** (historique conservé, la page publique affiche un message et des alternatives).

## Au quotidien
- **Tableau de bord** : à placer, en attente de validation, licences à vérifier, demandes d'annulation, exceptions.
- **Inscription** : proposer/changer un groupe, statut de licence, facturer un supplément licence après vérification, encaissement manuel (chèque, virement, espèces, avec justificatif), remboursement (motif obligatoire, plafonné), annulation (libère la place et propose la liste d'attente ; remboursement = décision séparée).
- **Saisie club** : Offres → « Saisir une inscription », puis « Préparer un règlement au club » ou « Envoyer un lien de paiement ».
- **Groupes & présences** : choisir la séance, pointer présent / absent / absence signalée, exporter la liste.
- **Paiements** : échéances exigibles non réglées, contestations, export comptable CSV.
- **Emails** : historique ; en test, rien n'est envoyé.
- **Reprise ancien parcours** : import CSV des demandes de `stages.…/reserver` (statut « à examiner », jamais des inscriptions payées).

## Exceptions
« Paiement reçu sans place » : proposer un autre groupe (placement) ou rembourser depuis la fiche, puis ajouter une note. « Contesté » : répondre dans le tableau de bord Stripe ; le statut se met à jour par webhook.
