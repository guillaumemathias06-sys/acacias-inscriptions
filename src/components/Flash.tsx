import { Notice } from "./ui";
export function Flash({ sp }: { sp: Record<string, string | undefined> }) {
  if (sp.ok) return <div className="mb-4"><Notice tone="success" title={sp.ok} /></div>;
  if (sp.erreur) return <div className="mb-4"><Notice tone="error" title={sp.erreur} /></div>;
  return null;
}
