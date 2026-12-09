import { LegalPage } from "@/components/LegalPage";
export const metadata = { title: "Mentions légales" };
export default function Page() {
  return <LegalPage title="Mentions légales" sections={[
    ["Éditeur", "[Dénomination du club, adresse, représentant légal, contact — à compléter]"],
    ["Hébergement", "[Hébergeur, adresse — à compléter]"],
    ["Directeur de la publication", "[À compléter]"],
  ]} />;
}
