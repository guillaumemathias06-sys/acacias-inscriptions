import type { ReactNode } from "react";

const TONES = {
  info: { cls: "bg-club-ice border-club-sky text-club-ink", icon: "ℹ", label: "Information" },
  success: { cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]", icon: "✓", label: "Succès" },
  warning: { cls: "bg-[#FFF5E6] border-[#F2C27A] text-[color:var(--warning)]", icon: "!", label: "Attention" },
  error: { cls: "bg-[#FDECEA] border-[#F0A7A0] text-[color:var(--danger)]", icon: "✕", label: "Erreur" },
};

/** Message avec icône + libellé textuel : l'état n'est jamais signalé uniquement par une couleur. */
export function Notice({ tone = "info", title, children, role }: { tone?: keyof typeof TONES; title?: string; children?: ReactNode; role?: "alert" | "status" }) {
  const t = TONES[tone];
  return (
    <div role={role ?? (tone === "error" ? "alert" : "status")} className={`rounded-xl border px-4 py-3 ${t.cls}`}>
      <p className="font-semibold"><span aria-hidden="true" className="mr-2">{t.icon}</span><span className="sr-only">{t.label} : </span>{title}</p>
      {children && <div className="mt-1 text-club-ink">{children}</div>}
    </div>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Brouillon", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  TO_PLACE: { label: "À placer", cls: "bg-club-ice border-club-sky text-club-deep" },
  PENDING_VALIDATION: { label: "En attente de validation", cls: "bg-[#FFF5E6] border-[#F2C27A] text-[color:var(--warning)]" },
  PENDING_PAYMENT: { label: "En attente de paiement", cls: "bg-[#FFF5E6] border-[#F2C27A] text-[color:var(--warning)]" },
  CONFIRMED: { label: "Confirmée", cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]" },
  WAITLIST: { label: "Liste d'attente", cls: "bg-club-ice border-club-sky text-club-deep" },
  CANCELLED: { label: "Annulée", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  UNPAID: { label: "Non payé", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  PARTIALLY_PAID: { label: "Partiellement payé", cls: "bg-club-ice border-club-sky text-club-deep" },
  PAID: { label: "Payé", cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]" },
  OVERDUE: { label: "Échéance en retard", cls: "bg-[#FDECEA] border-[#F0A7A0] text-[color:var(--danger)]" },
  PARTIALLY_REFUNDED: { label: "Partiellement remboursé", cls: "bg-club-ice border-club-sky text-club-deep" },
  REFUNDED: { label: "Remboursé", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  DISPUTED: { label: "Contesté", cls: "bg-[#FDECEA] border-[#F0A7A0] text-[color:var(--danger)]" },
  PUBLISHED: { label: "Publiée", cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]" },
  UNPUBLISHED: { label: "Dépubliée", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  ARCHIVED: { label: "Archivée", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  TO_VERIFY: { label: "À vérifier", cls: "bg-[#FFF5E6] border-[#F2C27A] text-[color:var(--warning)]" },
  VALID: { label: "Valide", cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]" },
  TO_RENEW: { label: "À renouveler", cls: "bg-[#FFF5E6] border-[#F2C27A] text-[color:var(--warning)]" },
  TO_CREATE: { label: "À créer", cls: "bg-club-ice border-club-sky text-club-deep" },
  NOT_APPLICABLE: { label: "Non applicable", cls: "bg-gray-50 border-gray-300 text-gray-700" },
  SCHEDULED: { label: "Planifiée", cls: "bg-club-ice border-club-sky text-club-deep" },
  PROCESSING: { label: "En cours", cls: "bg-club-ice border-club-sky text-club-deep" },
  FAILED: { label: "Échec", cls: "bg-[#FDECEA] border-[#F0A7A0] text-[color:var(--danger)]" },
  REQUIRES_ACTION: { label: "Action requise", cls: "bg-[#FDECEA] border-[#F0A7A0] text-[color:var(--danger)]" },
  SUCCEEDED: { label: "Réussi", cls: "bg-[#EAF7EF] border-[#9CD3B0] text-[color:var(--success)]" },
};
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "bg-gray-50 border-gray-300 text-gray-700" };
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
}
export const statusLabel = (s: string) => STATUS[s]?.label ?? s;

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-heading text-3xl sm:text-4xl font-bold text-club-ink">{children}</h1>
      {sub && <p className="mt-2 text-club-muted max-w-2xl">{sub}</p>}
    </div>
  );
}

export function Dl({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="font-semibold text-club-muted">{k}</dt>
          <dd className="text-club-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
