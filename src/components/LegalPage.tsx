import { Notice } from "./ui";
export function LegalPage({ title, sections }: { title: string; sections: [string, string][] }) {
  return (
    <article className="max-w-3xl space-y-5">
      <h1 className="font-heading text-3xl font-bold">{title}</h1>
      <Notice tone="warning" title="Document à compléter par le club">Les éléments entre crochets doivent être validés (identité juridique, règles de remboursement, régime fiscal, conditions fédérales). Rien n&apos;est présumé.</Notice>
      {sections.map(([h, t]) => (
        <section key={h} className="card"><h2 className="font-heading text-xl font-bold mb-2">{h}</h2><p className="whitespace-pre-line">{t}</p></section>
      ))}
    </article>
  );
}
