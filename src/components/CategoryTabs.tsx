import Link from "next/link";
import { CATEGORIES, CATEGORY_ORDER, type CategoryKey } from "@/lib/catalog";

export function CategoryTabs({ active, counts }: { active: CategoryKey; counts: Record<CategoryKey, number> }) {
  return (
    <nav aria-label="Rubriques" className="mb-6">
      <ul className="grid grid-cols-3 gap-2" role="list">
        {CATEGORY_ORDER.map((k) => {
          const c = CATEGORIES[k];
          const on = k === active;
          return (
            <li key={k}>
              <Link href={`/offres?cat=${k}`} aria-current={on ? "page" : undefined}
                className="flex flex-col items-center justify-center rounded-2xl px-2 py-3 min-h-[64px] text-center font-heading font-bold border-2 transition-colors"
                style={on ? { background: c.color, color: "#fff", borderColor: c.color } : { background: c.soft, color: c.color, borderColor: c.border }}>
                <span className="text-base sm:text-lg leading-tight">{c.label}</span>
                <span className="text-xs font-body font-semibold opacity-90">{counts[k]} offre{counts[k] > 1 ? "s" : ""}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
