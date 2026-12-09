import { Flash } from "@/components/Flash";
import { PageTitle } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { createOffer } from "../../actions";

export default async function NewOffer({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireStaff(["ADMIN", "REGISTRAR"]);
  return (
    <>
      <PageTitle>Nouvelle offre</PageTitle>
      <Flash sp={await searchParams} />
      <form action={createOffer} className="card grid sm:grid-cols-2 gap-4 max-w-3xl">
        <div><label htmlFor="title" className="label">Titre</label><input id="title" name="title" required className="input" /></div>
        <div><label htmlFor="slug" className="label">Identifiant d&apos;URL</label><input id="slug" name="slug" required className="input" placeholder="ex. stage-paques-padel" /></div>
        <div><label htmlFor="kind" className="label">Type</label><select id="kind" name="kind" className="input"><option value="SCHOOL">École</option><option value="CAMP">Stage</option><option value="KIDS_CLUB">Kids Club</option><option value="OTHER">Autre</option></select></div>
        <div><label htmlFor="sport" className="label">Sport</label><select id="sport" name="sport" className="input"><option value="TENNIS">Tennis</option><option value="PADEL">Padel</option><option value="DUO">Duo</option><option value="MULTI">Multi-activités</option></select></div>
        <div><label htmlFor="audience" className="label">Public</label><select id="audience" name="audience" className="input"><option value="CHILD">Enfants / ados</option><option value="ADULT">Adultes</option><option value="MIXED">Tous</option></select></div>
        <div className="sm:col-span-2"><button className="btn-primary">Créer en brouillon</button></div>
      </form>
    </>
  );
}
