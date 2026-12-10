import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { StaffRole } from "./auth-core";

/**
 * Jeux de données exportables (CSV UTF-8, protégés contre l'injection de formules).
 * Les mots de passe (hachés), jetons et secrets ne sont jamais exportés.
 */
type Dataset = { label: string; description: string; roles: StaffRole[]; query: SQL; headers: [string, string][] };

const eur = (col: string) => sql.raw(`round(${col}::numeric / 100, 2)`);
const ALL: StaffRole[] = ["ADMIN"];
const FIN: StaffRole[] = ["ADMIN", "FINANCE_READ"];
const REG: StaffRole[] = ["ADMIN", "REGISTRAR", "FINANCE_READ"];

export const DATASETS: Record<string, Dataset> = {
  familles: {
    label: "Familles et comptes", roles: ALL,
    description: "Un foyer par ligne : compte, responsable légal, coordonnées, nombre de participants et d'inscriptions.",
    headers: [["foyer_id", "Foyer (id)"], ["compte_email", "Email du compte"], ["compte_cree", "Compte créé le"], ["responsable", "Responsable légal"], ["lien", "Lien"], ["resp_email", "Email responsable"], ["resp_tel", "Téléphone"], ["adresse", "Adresse"], ["participants", "Participants"], ["inscriptions", "Inscriptions"]],
    query: sql`
      select h.id as foyer_id,
        (select string_agg(u.email, ', ') from household_memberships m join users u on u.id = m.user_id where m.household_id = h.id) as compte_email,
        (select min(u.created_at) from household_memberships m join users u on u.id = m.user_id where m.household_id = h.id) as compte_cree,
        g.first_name || ' ' || g.last_name as responsable, g.relationship as lien, g.email as resp_email, g.phone as resp_tel,
        concat_ws(', ', g.street, g.street2, g.postal_code || ' ' || g.city, g.country) as adresse,
        (select count(*) from participants p where p.household_id = h.id) as participants,
        (select count(*) from registrations r where r.household_id = h.id) as inscriptions
      from households h
      left join lateral (select * from guardianships g where g.household_id = h.id and g.is_primary order by g.created_at limit 1) g on true
      order by h.created_at desc`,
  },
  participants: {
    label: "Participants", roles: ALL,
    description: "Identité, date de naissance, adresse, contact d'urgence, responsable légal.",
    headers: [["id", "Id"], ["nom", "Nom"], ["prenom", "Prénom"], ["naissance", "Naissance"], ["email", "Email (adulte)"], ["telephone", "Téléphone (adulte)"], ["adresse", "Adresse"], ["urgence", "Contact d'urgence"], ["urgence_tel", "Tél. urgence"], ["responsable", "Responsable"], ["resp_email", "Email responsable"], ["resp_tel", "Tél. responsable"], ["foyer_id", "Foyer"], ["cree_le", "Créé le"]],
    query: sql`
      select p.id, p.last_name as nom, p.first_name as prenom, p.birth_date as naissance, p.email, p.phone as telephone,
        concat_ws(', ', p.street, p.street2, p.postal_code || ' ' || p.city, p.country) as adresse,
        p.emergency_contact_name as urgence, p.emergency_contact_phone as urgence_tel,
        g.first_name || ' ' || g.last_name as responsable, g.email as resp_email, g.phone as resp_tel, p.household_id as foyer_id, p.created_at as cree_le
      from participants p left join guardianships g on g.participant_id = p.id and g.is_primary
      order by p.last_name, p.first_name`,
  },
  inscriptions: {
    label: "Inscriptions", roles: REG,
    description: "Toutes les inscriptions avec offre, formule, groupe(s), statuts, montant, licence et provenance.",
    headers: [["reference", "Référence"], ["statut", "Statut"], ["statut_financier", "Statut financier"], ["rubrique", "Rubrique"], ["offre", "Offre"], ["formule", "Formule"], ["groupes", "Groupe(s)"], ["dates", "Dates (journée)"], ["options", "Options"], ["nom", "Nom"], ["prenom", "Prénom"], ["naissance", "Naissance"], ["resp_email", "Email responsable / adulte"], ["resp_tel", "Téléphone"], ["niveau", "Niveau déclaré"], ["disponibilites", "Disponibilités"], ["total_eur", "Total (€)"], ["licence", "Licence"], ["licence_num", "N° licence"], ["provenance", "Provenance"], ["campagne", "Campagne"], ["creee_le", "Créée le"], ["confirmee_le", "Confirmée le"], ["annulee_le", "Annulée le"], ["motif_annulation", "Motif d'annulation"]],
    query: sql`
      select r.reference, r.status as statut, r.financial_status as statut_financier,
        coalesce(o.category, case when o.sport = 'PADEL' then 'padel' when o.kind = 'CAMP' then 'stages' else 'tennis' end) as rubrique,
        o.title as offre, v.label as formule,
        (select string_agg(gr.name, ' + ') from registration_components rc join groups gr on gr.id = rc.group_id where rc.registration_id = r.id) as groupes,
        array_to_string(r.selected_dates, ' ') as dates, array_to_string(r.option_codes, ' ') as options,
        p.last_name as nom, p.first_name as prenom, p.birth_date as naissance,
        coalesce(g.email, p.email) as resp_email, coalesce(g.phone, p.phone) as resp_tel, r.declared_level as niveau, r.availability as disponibilites,
        ${eur("r.total_cents")} as total_eur, l.status as licence, l.number as licence_num, r.source as provenance, c.code as campagne,
        r.created_at as creee_le, r.confirmed_at as confirmee_le, r.cancelled_at as annulee_le, r.cancel_reason as motif_annulation
      from registrations r join offers o on o.id = r.offer_id join offer_variants v on v.id = r.variant_id join participants p on p.id = r.participant_id
      left join guardianships g on g.participant_id = p.id and g.is_primary left join licence_records l on l.registration_id = r.id
      left join campaigns c on c.id = r.campaign_id
      order by r.created_at desc`,
  },
  paiements: {
    label: "Encaissements", roles: FIN,
    description: "Chaque encaissement (carte, chèque, virement, espèces) avec reçu, justificatif et remboursements.",
    headers: [["recu", "Reçu"], ["date", "Date"], ["moyen", "Moyen"], ["prestataire", "Prestataire"], ["statut", "Statut"], ["montant_eur", "Montant (€)"], ["rembourse_eur", "Remboursé (€)"], ["justificatif", "Justificatif"], ["commande", "Commande"], ["inscription", "Inscription"], ["participant", "Participant"], ["offre", "Offre"], ["echeance", "Échéance n°"]],
    query: sql`
      select pay.receipt_number as recu, pay.received_at as date, pay.method as moyen, pay.provider as prestataire, pay.status as statut,
        ${eur("pay.amount_cents")} as montant_eur,
        round(coalesce((select sum(rf.amount_cents) from refunds rf where rf.payment_id = pay.id and rf.status = 'succeeded'), 0)::numeric / 100, 2) as rembourse_eur,
        coalesce(pay.proof_note, pay.provider_ref) as justificatif, o.number as commande, r.reference as inscription,
        p.first_name || ' ' || p.last_name as participant, off.title as offre, i.seq as echeance
      from payments pay join orders o on o.id = pay.order_id join registrations r on r.id = o.registration_id
      join participants p on p.id = r.participant_id join offers off on off.id = r.offer_id left join installments i on i.id = pay.installment_id
      order by pay.received_at desc`,
  },
  commandes: {
    label: "Commandes (lignes)", roles: FIN,
    description: "Détail des montants commandés par ligne : activité, licence, option, frais.",
    headers: [["commande", "Commande"], ["date", "Date"], ["statut", "Statut"], ["inscription", "Inscription"], ["categorie", "Catégorie"], ["libelle", "Libellé"], ["quantite", "Quantité"], ["montant_eur", "Montant (€)"]],
    query: sql`
      select o.number as commande, o.created_at as date, o.status as statut, r.reference as inscription, it.category as categorie, it.label as libelle, it.quantity as quantite, ${eur("it.amount_cents")} as montant_eur
      from order_items it join orders o on o.id = it.order_id join registrations r on r.id = o.registration_id
      order by o.created_at desc`,
  },
  echeances: {
    label: "Échéances", roles: FIN,
    description: "Échéanciers : date, montant, statut, tentatives et dernière erreur.",
    headers: [["inscription", "Inscription"], ["seq", "N°"], ["date", "Date"], ["montant_eur", "Montant (€)"], ["statut", "Statut"], ["tentatives", "Tentatives"], ["erreur", "Dernière erreur"], ["payee_le", "Payée le"]],
    query: sql`
      select r.reference as inscription, i.seq, i.due_date as date, ${eur("i.amount_cents")} as montant_eur, i.status as statut, i.attempt_count as tentatives, i.last_error as erreur, i.paid_at as payee_le
      from installments i join payment_plans pl on pl.id = i.plan_id join orders o on o.id = pl.order_id join registrations r on r.id = o.registration_id
      order by r.reference, i.seq`,
  },
  remboursements: {
    label: "Remboursements", roles: FIN,
    description: "Remboursements et avoirs.",
    headers: [["avoir", "Avoir"], ["date", "Date"], ["montant_eur", "Montant (€)"], ["statut", "Statut"], ["motif", "Motif"], ["recu", "Reçu d'origine"], ["inscription", "Inscription"]],
    query: sql`
      select rf.credit_note_number as avoir, rf.created_at as date, ${eur("rf.amount_cents")} as montant_eur, rf.status as statut, rf.reason as motif, pay.receipt_number as recu, r.reference as inscription
      from refunds rf join payments pay on pay.id = rf.payment_id join orders o on o.id = pay.order_id join registrations r on r.id = o.registration_id
      order by rf.created_at desc`,
  },
  licences: {
    label: "Licences", roles: REG,
    description: "Déclarations et statuts de licence par participant.",
    headers: [["nom", "Nom"], ["prenom", "Prénom"], ["naissance", "Naissance"], ["sport", "Sport"], ["declaration", "Déclaration"], ["numero", "Numéro"], ["type", "Type"], ["statut", "Statut"], ["supplement_eur", "Supplément (€)"], ["facture", "Facturé"], ["inscription", "Inscription"], ["verifiee_le", "Vérifiée le"]],
    query: sql`
      select p.last_name as nom, p.first_name as prenom, p.birth_date as naissance, l.sport, l.declaration, l.number as numero, l.licence_type as type, l.status as statut,
        ${eur("l.fee_cents")} as supplement_eur, l.fee_billed as facture, r.reference as inscription, l.verified_at as verifiee_le
      from licence_records l join participants p on p.id = l.participant_id left join registrations r on r.id = l.registration_id
      order by p.last_name, p.first_name`,
  },
  presences: {
    label: "Présences", roles: ["ADMIN", "REGISTRAR"],
    description: "Pointage par séance (présent, absent, absence signalée).",
    headers: [["date", "Date"], ["groupe", "Groupe"], ["offre", "Offre"], ["nom", "Nom"], ["prenom", "Prénom"], ["statut", "Statut"], ["pointe_le", "Pointé le"]],
    query: sql`
      select s.date, g.name as groupe, o.title as offre, p.last_name as nom, p.first_name as prenom, a.status as statut, a.recorded_at as pointe_le
      from attendance a join activity_sessions s on s.id = a.session_id join groups g on g.id = s.group_id join offers o on o.id = g.offer_id join participants p on p.id = a.participant_id
      order by s.date desc, g.name, p.last_name`,
  },
  consentements: {
    label: "Consentements", roles: ALL,
    description: "Acceptations horodatées (conditions, confidentialité, attestation, prospection, droit à l'image).",
    headers: [["date", "Date"], ["inscription", "Inscription"], ["participant", "Participant"], ["type", "Type"], ["accorde", "Accordé"], ["version", "Version du texte"]],
    query: sql`
      select c.at as date, r.reference as inscription, p.first_name || ' ' || p.last_name as participant, c.kind as type, c.granted as accorde, c.text_version as version
      from consents c left join registrations r on r.id = c.registration_id left join participants p on p.id = c.participant_id
      order by c.at desc`,
  },
  prospection: {
    label: "Contacts acceptant la prospection", roles: ALL,
    description: "Responsables / adultes ayant coché « recevoir les actualités » (dernier choix connu).",
    headers: [["email", "Email"], ["nom", "Nom"], ["prenom", "Prénom"], ["telephone", "Téléphone"], ["accorde_le", "Accordé le"]],
    query: sql`
      select * from (
        select distinct on (coalesce(g.email, p.email)) coalesce(g.email, p.email) as email, coalesce(g.last_name, p.last_name) as nom, coalesce(g.first_name, p.first_name) as prenom,
          coalesce(g.phone, p.phone) as telephone, c.at as accorde_le, c.granted
        from consents c join participants p on p.id = c.participant_id left join guardianships g on g.participant_id = p.id and g.is_primary
        where c.kind = 'marketing'
        order by coalesce(g.email, p.email), c.at desc
      ) t where t.granted order by t.nom`,
  },
  demandes_info: {
    label: "Demandes « Être informé »", roles: ["ADMIN", "REGISTRAR"],
    description: "Contacts laissés sur les offres sans tarif (ex. stage padel adultes).",
    headers: [["date", "Date"], ["offre", "Offre"], ["nom", "Nom"], ["email", "Email"], ["telephone", "Téléphone"], ["message", "Message"]],
    query: sql`select i.created_at as date, o.title as offre, i.name as nom, i.email, i.phone as telephone, i.message from interest_requests i join offers o on o.id = i.offer_id order by i.created_at desc`,
  },
  offres: {
    label: "Offres et tarifs", roles: REG,
    description: "Catalogue : offres, formules, prix courants, statut.",
    headers: [["rubrique", "Rubrique"], ["offre", "Offre"], ["statut", "Statut"], ["formule", "Formule"], ["unite", "Unité"], ["prix_eur", "Prix courant (€)"], ["mode", "Mode d'inscription"], ["licence", "Licence"]],
    query: sql`
      select coalesce(o.category, case when o.sport = 'PADEL' then 'padel' when o.kind = 'CAMP' then 'stages' else 'tennis' end) as rubrique,
        o.title as offre, o.status as statut, v.label as formule, v.unit as unite,
        round((select pv.amount_cents from price_versions pv where pv.variant_id = v.id and pv.valid_from <= now() order by pv.valid_from desc limit 1)::numeric / 100, 2) as prix_eur,
        o.placement_mode as mode, o.licence_requirement as licence
      from offers o join offer_variants v on v.offer_id = o.id order by o.title, v.sort_order`,
  },
  groupes: {
    label: "Groupes et remplissage", roles: ["ADMIN", "REGISTRAR"],
    description: "Groupes, créneaux, capacité, nombre d'inscrits confirmés.",
    headers: [["offre", "Offre"], ["groupe", "Groupe"], ["periode", "Période"], ["horaires", "Horaires"], ["capacite", "Capacité"], ["inscrits", "Inscrits confirmés"], ["seances", "Séances"], ["premiere", "Première séance"], ["derniere", "Dernière séance"]],
    query: sql`
      select o.title as offre, g.name as groupe, g.period_label as periode, concat_ws('–', g.start_time, g.end_time) as horaires, g.capacity_max as capacite,
        (select count(distinct sr.registration_id) from seat_reservations sr join activity_sessions s2 on s2.id = sr.session_id where s2.group_id = g.id and sr.status = 'CONFIRMED') as inscrits,
        (select count(*) from activity_sessions s where s.group_id = g.id and not s.cancelled) as seances,
        (select min(date) from activity_sessions s where s.group_id = g.id) as premiere, (select max(date) from activity_sessions s where s.group_id = g.id) as derniere
      from groups g join offers o on o.id = g.offer_id order by o.title, g.name`,
  },
  emails: {
    label: "Historique des emails", roles: ALL,
    description: "Emails envoyés par le site (sans le contenu des liens de connexion).",
    headers: [["date", "Date"], ["destinataire", "Destinataire"], ["modele", "Modèle"], ["objet", "Objet"], ["statut", "Statut"], ["envoye_le", "Envoyé le"]],
    query: sql`select created_at as date, "to" as destinataire, template as modele, subject as objet, status as statut, sent_at as envoye_le from email_messages order by created_at desc`,
  },
  reprise: {
    label: "Demandes de l'ancien formulaire", roles: ALL,
    description: "Pré-réservations importées depuis l'ancien parcours.",
    headers: [["importee_le", "Importée le"], ["email", "Email parent"], ["telephone", "Téléphone"], ["enfant", "Enfant"], ["age", "Âge"], ["formule", "Formule"], ["vacances", "Vacances"], ["semaines", "Semaines"], ["repas", "Repas"], ["statut", "Statut"]],
    query: sql`select imported_at as importee_le, parent_email as email, parent_phone as telephone, child_name as enfant, child_age as age, formula as formule, holidays as vacances, weeks as semaines, meals as repas, status as statut from legacy_requests order by imported_at desc`,
  },
};

export function canExport(role: StaffRole | null | undefined, key: string) {
  const d = DATASETS[key];
  return !!d && !!role && d.roles.includes(role);
}

export async function runExport(key: string) {
  const d = DATASETS[key];
  const res = await db.execute<Record<string, unknown>>(d.query);
  return { headers: d.headers.map(([, h]) => h), rows: res.rows.map((r) => d.headers.map(([k]) => r[k])) };
}
