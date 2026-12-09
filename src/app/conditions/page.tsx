import { LegalPage } from "@/components/LegalPage";
export const metadata = { title: "Conditions d'inscription" };
export default function Page() {
  return <LegalPage title="Conditions d'inscription" sections={[
    ["Organisateur", "[Dénomination, forme juridique, adresse, SIREN/RNA du club — à compléter]"],
    ["Inscription", "L'inscription est confirmée après paiement intégral (stages) ou après règlement de la première échéance (écoles), et attribution d'un groupe le cas échéant. Les groupes et horaires sont gérés par la direction sportive."],
    ["Prix et paiement", "Les prix affichés sont ceux de l'offre au moment de la commande ; ils sont figés pour votre inscription. Les stages se règlent en une seule fois. Les écoles peuvent, si l'offre le prévoit, être réglées en plusieurs échéances aux dates indiquées avant l'engagement. [Régime fiscal / TVA à confirmer]"],
    ["Licence", "[Règles fédérales et conditions de licence pour la saison — à compléter]. Une licence déclarée est vérifiée par le club."],
    ["Annulation et remboursement", "[Politique d'annulation et de remboursement — à compléter]. Toute demande est traitée selon la politique de l'offre ; aucun remboursement n'est automatique."],
    ["Impayés", "En cas d'échec d'une échéance, un lien de régularisation est envoyé. [Conséquences d'un impayé — à définir par le club]"],
  ]} />;
}
