import { LegalPage } from "@/components/LegalPage";
export const metadata = { title: "Confidentialité" };
export default function Page() {
  return <LegalPage title="Protection des données personnelles" sections={[
    ["Responsable du traitement", "[Club, adresse, contact — à compléter]"],
    ["Données collectées", "Identité et date de naissance du participant, coordonnées du responsable légal (mineurs) ou du participant (adultes), adresse nécessaire à la licence, contact d'urgence, niveau déclaré, informations de licence, historique d'inscription, de paiement et de présence. Aucune donnée de carte bancaire n'est stockée par le club (traitée par le prestataire de paiement). Aucune donnée médicale détaillée n'est demandée."],
    ["Finalités et bases légales", "Gestion des inscriptions et des activités (exécution du contrat), obligations comptables et fédérales (obligation légale), sécurité des mineurs (intérêt légitime). Prospection et droit à l'image : uniquement avec votre consentement, retirable à tout moment."],
    ["Destinataires", "Équipe du club habilitée, entraîneurs pour leurs groupes uniquement, prestataire de paiement, prestataire d'emails, hébergeur [à préciser, hébergement prévu dans l'Union européenne], fédération pour la licence."],
    ["Durées de conservation", "[À définir selon les obligations comptables et fédérales]"],
    ["Vos droits", "Accès, rectification, effacement, limitation, opposition, portabilité : [adresse de contact à compléter]. Réclamation possible auprès de la CNIL."],
  ]} />;
}
