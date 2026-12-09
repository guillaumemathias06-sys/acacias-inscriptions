"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Comp = { sport: string; label: string; minutes?: number };
export type FormOffer = {
  slug: string; title: string; kind: string; placementMode: string; licenceRequirement: string; licenceSport: string | null; levels: string[];
  ageReferenceDate: string | null;
  variants: { id: string; label: string; format: string | null; unit: string; priceCents: number | null; note: string | null; components: Comp[] }[];
  groups: { id: string; name: string; sport: string | null; level: string | null; schedule: string; location: string | null; periodLabel: string | null; remaining: number | null; variantIds: string[];
    firstDate: string | null; lastDate: string | null; sessionCount: number; days: { date: string; remaining: number | null }[] }[];
  options: { code: string; label: string; unit: string; priceCents: number | null; dayPriceCents: number | null; eligibleForDay: boolean; variantIds?: string[] }[];
  licenceRates: { label: string; minAge: number | null; maxAge: number | null; amountCents: number | null }[];
  termsText: string | null; cancellationPolicy: string | null;
};
type Address = { street: string; street2: string; postalCode: string; city: string; country: string };
export type Prefill = {
  participants: { id: string; firstName: string; lastName: string; birthDate: string; email: string; phone: string; address: Address; emergencyContactName: string; emergencyContactPhone: string }[];
  guardian: { firstName: string; lastName: string; relationship: string; email: string; phone: string; address: Address } | null;
};

const emptyAddress: Address = { street: "", street2: "", postalCode: "", city: "", country: "France" };
const STEPS = ["Formule", "Participant", "Licence et options", "Récapitulatif"];
const euros = (c: number | null) => (c === null ? "À renseigner" : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100));
const fmtDay = (d: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
function ageOn(birth: string, ref: string) {
  const [by, bm, bd] = birth.split("-").map(Number); const [ry, rm, rd] = ref.split("-").map(Number);
  let a = ry - by; if (rm < bm || (rm === bm && rd < bd)) a--; return a;
}
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });

export function RegistrationForm({ offer, prefill, source, staffMode = false }: { offer: FormOffer; prefill: Prefill | null; source: { src?: string; campaign?: string }; staffMode?: boolean }) {
  const router = useRouter();
  const storageKey = `acacias-draft-${offer.slug}`;
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [variantId, setVariantId] = useState(offer.variants.length === 1 ? offer.variants[0].id : "");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [availability, setAvailability] = useState("");
  const [existingId, setExistingId] = useState<string>("");
  const [p, setP] = useState({ firstName: "", lastName: "", birthDate: "", email: "", phone: "", address: { ...emptyAddress }, sameAddressAsGuardian: true, emergencyContactName: "", emergencyContactPhone: "" });
  const [g, setG] = useState(prefill?.guardian ?? { firstName: "", lastName: "", relationship: "", email: "", phone: "", address: { ...emptyAddress } });
  const [level, setLevel] = useState("");
  const [playtomic, setPlaytomic] = useState("");
  const [licence, setLicence] = useState<{ declaration: "" | "HAS_LICENCE" | "NO_LICENCE" | "UNKNOWN"; number: string; licenceType: string; wanted: boolean }>({ declaration: "", number: "", licenceType: "", wanted: false });
  const [optionCodes, setOptionCodes] = useState<string[]>([]);
  const [consents, setConsents] = useState({ terms: false, privacyNotice: false, guardianAttestation: false, marketing: false, imageRights: false });

  // Brouillon local (reprise après rechargement) — aucune donnée envoyée tant que non validé
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.variantId) setVariantId(d.variantId); if (d.groupIds) setGroupIds(d.groupIds); if (d.dates) setDates(d.dates);
        if (d.p) setP(d.p); if (d.g) setG(d.g); if (d.level) setLevel(d.level); if (d.licence) setLicence(d.licence); if (d.optionCodes) setOptionCodes(d.optionCodes);
        if (d.availability) setAvailability(d.availability);
      }
    } catch { /* stockage indisponible */ }
  }, [storageKey]);
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ variantId, groupIds, dates, p, g, level, licence, optionCodes, availability })); } catch { /* ignore */ }
  }, [storageKey, variantId, groupIds, dates, p, g, level, licence, optionCodes, availability]);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; } // pas de vol du focus au chargement
    headingRef.current?.focus();
  }, [step]);

  const variant = offer.variants.find((v) => v.id === variantId);
  const comps = variant?.components ?? [];
  const isDay = variant?.unit === "DAY";
  const direct = offer.placementMode === "DIRECT";
  const minor = p.birthDate ? ageOn(p.birthDate, todayIso()) < 18 : null;
  const licenceApplies = offer.licenceRequirement === "REQUIRED" || offer.licenceRequirement === "OPTIONAL";
  const groupsFor = (c: Comp) => offer.groups.filter((gr) => variant && gr.variantIds.includes(variant.id) && (!gr.sport || gr.sport === c.sport));

  const estimate = useMemo(() => {
    if (!variant) return null;
    const lines: [string, number | null][] = [];
    const qty = isDay ? dates.length : 1;
    lines.push([`${variant.label}${isDay ? ` × ${qty} jour(s)` : ""}`, variant.priceCents === null ? null : variant.priceCents * qty]);
    for (const code of optionCodes) {
      const o = offer.options.find((x) => x.code === code); if (!o) continue;
      lines.push([o.label, isDay ? (o.dayPriceCents === null ? null : o.dayPriceCents * qty) : o.priceCents]);
    }
    if (licenceApplies && licence.declaration === "NO_LICENCE" && (offer.licenceRequirement === "REQUIRED" || licence.wanted) && p.birthDate && offer.ageReferenceDate) {
      const age = ageOn(p.birthDate, offer.ageReferenceDate);
      const r = offer.licenceRates.find((x) => (x.minAge === null || age >= x.minAge) && (x.maxAge === null || age <= x.maxAge));
      lines.push([`Licence${r ? ` (${r.label})` : ""}`, r?.amountCents ?? null]);
    }
    const total = lines.some(([, v]) => v === null) ? null : lines.reduce((s, [, v]) => s + (v ?? 0), 0);
    return { lines, total };
  }, [variant, isDay, dates, optionCodes, offer, licence, licenceApplies, p.birthDate]);

  function validate(s: number) {
    const e: Record<string, string> = {};
    if (s === 0) {
      if (!variant) e.variant = "Choisissez une formule.";
      if (variant && direct) comps.forEach((c, i) => { if (!groupIds[i]) e[`group-${i}`] = `Choisissez un créneau pour « ${c.label} ».`; });
      if (isDay && dates.length === 0) e.dates = "Choisissez au moins une date.";
      if (!direct && !availability.trim()) e.availability = "Indiquez vos disponibilités pour aider le club à proposer un groupe.";
    }
    if (s === 1) {
      if (!p.firstName.trim()) e.firstName = "Prénom obligatoire.";
      if (!p.lastName.trim()) e.lastName = "Nom obligatoire.";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) || p.birthDate >= todayIso()) e.birthDate = "Date de naissance valide obligatoire.";
      const needAddr = minor === false || (minor && !p.sameAddressAsGuardian);
      if (minor === false) {
        if (!/^\S+@\S+\.\S+$/.test(p.email)) e.email = "Adresse email valide obligatoire.";
        if (!/^[+0-9 ().-]{8,20}$/.test(p.phone)) e.phone = "Téléphone valide obligatoire.";
      }
      if (needAddr) {
        if (!p.address.street.trim()) e.street = "Rue obligatoire.";
        if (!/^[0-9A-Za-z \-]{3,10}$/.test(p.address.postalCode)) e.postalCode = "Code postal valide obligatoire.";
        if (!p.address.city.trim()) e.city = "Ville obligatoire.";
      }
      if (minor) {
        if (!g.firstName.trim()) e["g-firstName"] = "Prénom du responsable obligatoire.";
        if (!g.lastName.trim()) e["g-lastName"] = "Nom du responsable obligatoire.";
        if (!g.relationship.trim()) e["g-relationship"] = "Lien avec l'enfant obligatoire.";
        if (!/^\S+@\S+\.\S+$/.test(g.email)) e["g-email"] = "Adresse email valide obligatoire.";
        if (!/^[+0-9 ().-]{8,20}$/.test(g.phone)) e["g-phone"] = "Téléphone valide obligatoire.";
        if (!g.address.street.trim()) e["g-street"] = "Rue obligatoire.";
        if (!/^[0-9A-Za-z \-]{3,10}$/.test(g.address.postalCode)) e["g-postalCode"] = "Code postal valide obligatoire.";
        if (!g.address.city.trim()) e["g-city"] = "Ville obligatoire.";
        if (!p.emergencyContactName.trim() || !/^[+0-9 ().-]{8,20}$/.test(p.emergencyContactPhone)) e.emergency = "Contact d'urgence (nom et téléphone) obligatoire pour un mineur.";
      }
      if (offer.ageReferenceDate && p.birthDate) { /* contrôle d'âge définitif côté serveur */ }
    }
    if (s === 2) {
      if (!level) e.level = "Indiquez un niveau (ou « Je ne sais pas »).";
      if (licenceApplies && !licence.declaration) e.licence = "Indiquez la situation de licence.";
      if (licence.declaration === "HAS_LICENCE" && !licence.number.trim()) e.licenceNumber = "Numéro de licence obligatoire.";
    }
    if (s === 3) {
      if (!consents.terms) e.terms = "Vous devez accepter les conditions d'inscription.";
      if (!consents.privacyNotice) e.privacyNotice = "Merci de confirmer avoir pris connaissance de l'information de confidentialité.";
      if (minor && !consents.guardianAttestation) e.guardianAttestation = "Attestation de responsabilité légale obligatoire.";
    }
    setErrors(e);
    if (Object.keys(e).length) setTimeout(() => summaryRef.current?.focus(), 0);
    return Object.keys(e).length === 0;
  }

  async function submit() {
    if (!validate(3)) return;
    setSubmitting(true); setServerError(null);
    try {
      const body = {
        offerSlug: offer.slug, variantId, groupIds: direct ? groupIds.slice(0, comps.length) : [], selectedDates: isDay ? dates : [],
        availability: direct ? undefined : availability, existingParticipantId: existingId || undefined,
        participant: { firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, email: minor ? "" : p.email, phone: minor ? "" : p.phone,
          address: minor && p.sameAddressAsGuardian ? undefined : { ...p.address, street2: p.address.street2 || undefined },
          sameAddressAsGuardian: !!minor && p.sameAddressAsGuardian, emergencyContactName: p.emergencyContactName, emergencyContactPhone: p.emergencyContactPhone },
        guardian: minor ? { ...g, address: { ...g.address, street2: g.address.street2 || undefined } } : undefined,
        declaredLevel: level, playtomicLevel: playtomic || undefined,
        licence: licenceApplies ? { declaration: licence.declaration, number: licence.number || undefined, licenceType: licence.licenceType || undefined, wanted: licence.wanted } : undefined,
        optionCodes, consents, source,
      };
      const res = await fetch("/api/registrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setServerError(data.error ?? "L'inscription n'a pas pu être enregistrée. Réessayez."); setSubmitting(false); setTimeout(() => summaryRef.current?.focus(), 0); return; }
      try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
      router.push(staffMode ? `/admin/inscriptions/${data.registrationId}` : data.next === "checkout" ? `/inscription/${data.registrationId}/paiement` : `/inscription/${data.registrationId}/demande`);
    } catch {
      setServerError("Connexion interrompue. Votre saisie est conservée : réessayez."); setSubmitting(false);
    }
  }

  const next = () => { if (validate(step)) setStep(step + 1); };
  const err = (k: string) => errors[k] ? { "aria-invalid": true as const, "aria-describedby": `err-${k}` } : {};
  const E = ({ k }: { k: string }) => (errors[k] ? <p id={`err-${k}`} className="error-text"><span aria-hidden="true">✕ </span>{errors[k]}</p> : null);
  const pickExisting = (id: string) => {
    setExistingId(id);
    const x = prefill?.participants.find((pp) => pp.id === id);
    if (x) setP({ ...p, firstName: x.firstName, lastName: x.lastName, birthDate: x.birthDate, email: x.email, phone: x.phone, address: x.address, emergencyContactName: x.emergencyContactName, emergencyContactPhone: x.emergencyContactPhone });
  };

  return (
    <div className="card" id="inscription">
      <ol className="flex gap-1 mb-5" aria-label="Étapes de l'inscription">
        {STEPS.map((s, i) => (
          <li key={s} className="flex-1" aria-current={i === step ? "step" : undefined}>
            <span className={`block h-1.5 rounded-full ${i <= step ? "bg-club-blue" : "bg-club-surface2"}`} aria-hidden="true" />
            <span className={`mt-1 text-xs ${i === step ? "block font-semibold text-club-ink" : "hidden sm:block text-club-muted"}`}>{i + 1}. {s}</span>
          </li>
        ))}
        <li className="flex-1" aria-hidden="true"><span className="block h-1.5 rounded-full bg-club-surface2" /><span className="mt-1 hidden sm:block text-xs text-club-muted">5. Paiement</span></li>
      </ol>
      <h2 ref={headingRef} tabIndex={-1} className="font-heading text-2xl font-bold mb-4 focus:outline-none focus-visible:outline-none">{STEPS[step]}</h2>

      <div ref={summaryRef} tabIndex={-1} aria-live="assertive">
        {(Object.keys(errors).length > 0 || serverError) && (
          <div role="alert" className="mb-4 rounded-xl border border-[#F0A7A0] bg-[#FDECEA] p-3 text-sm">
            <p className="font-semibold text-[color:var(--danger)]"><span aria-hidden="true">✕ </span>{serverError ?? "Merci de corriger les champs signalés :"}</p>
            {!serverError && <ul className="list-disc pl-5">{Object.values(errors).map((m) => <li key={m}>{m}</li>)}</ul>}
          </div>
        )}
      </div>

      {step === 0 && (
        <div className="space-y-5">
          <fieldset>
            <legend className="label">Formule</legend>
            <div className="grid gap-2">
              {offer.variants.map((v) => (
                <label key={v.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${variantId === v.id ? "border-club-blue bg-club-ice" : "border-club-surface2"}`}>
                  <input type="radio" name="variant" className="mt-1 h-5 w-5" checked={variantId === v.id} onChange={() => { setVariantId(v.id); setGroupIds([]); setDates([]); setOptionCodes([]); }} {...err("variant")} />
                  <span className="flex-1"><span className="font-semibold">{v.label}</span>{v.format && <span className="block hint">{v.format}</span>}{v.note && <span className="block hint">{v.note}</span>}</span>
                  <span className="font-heading font-bold whitespace-nowrap">{euros(v.priceCents)}</span>
                </label>
              ))}
            </div>
            <E k="variant" />
          </fieldset>

          {variant && direct && comps.map((c, i) => {
            const options = groupsFor(c);
            return (
              <fieldset key={i}>
                <legend className="label">{comps.length > 1 ? `Créneau — ${c.label}` : "Créneau"}</legend>
                {options.length === 0 ? <p className="hint">Aucun créneau ouvert pour le moment.</p> : (
                  <div className="grid gap-2">
                    {options.map((gr) => (
                      <label key={gr.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${groupIds[i] === gr.id ? "border-club-blue bg-club-ice" : "border-club-surface2"}`}>
                        <input type="radio" name={`group-${i}`} className="mt-1 h-5 w-5" checked={groupIds[i] === gr.id}
                          onChange={() => { const n = [...groupIds]; n[i] = gr.id; setGroupIds(n); setDates([]); }} {...err(`group-${i}`)} />
                        <span className="flex-1">
                          <span className="font-semibold">{gr.name}{gr.level ? ` — ${gr.level}` : ""}</span>
                          <span className="block hint">{[gr.periodLabel, gr.schedule, gr.location].filter(Boolean).join(" · ")}</span>
                          <span className="block hint">{gr.sessionCount ? `${gr.sessionCount} séance(s), du ${fmtDay(gr.firstDate!)} au ${fmtDay(gr.lastDate!)}` : "Calendrier à venir"}</span>
                        </span>
                        {gr.remaining !== null && <span className={`text-sm font-semibold whitespace-nowrap ${gr.remaining === 0 ? "text-[color:var(--danger)]" : "text-club-deep"}`}>{gr.remaining === 0 ? "Complet" : `${gr.remaining} place(s)`}</span>}
                      </label>
                    ))}
                  </div>
                )}
                <E k={`group-${i}`} />
              </fieldset>
            );
          })}

          {variant && isDay && groupIds[0] && (
            <fieldset>
              <legend className="label">Dates</legend>
              <div className="flex flex-wrap gap-2">
                {offer.groups.find((x) => x.id === groupIds[0])?.days.map((d) => {
                  const on = dates.includes(d.date); const full = d.remaining === 0;
                  return (
                    <label key={d.date} className={`inline-flex items-center gap-2 rounded-full border px-3 min-h-[44px] ${on ? "border-club-blue bg-club-ice" : "border-club-surface2"} ${full ? "opacity-60" : "cursor-pointer"}`}>
                      <input type="checkbox" className="h-5 w-5" disabled={full && !on} checked={on} onChange={() => setDates(on ? dates.filter((x) => x !== d.date) : [...dates, d.date].sort())} {...err("dates")} />
                      {fmtDay(d.date)}{full ? " (complet)" : ""}
                    </label>
                  );
                })}
              </div>
              <E k="dates" />
            </fieldset>
          )}

          {!direct && (
            <div>
              <label htmlFor="availability" className="label">Vos disponibilités</label>
              <p id="availability-hint" className="hint mb-1">La direction sportive constitue les groupes selon le niveau et les disponibilités. Vous recevrez une proposition de groupe puis un lien de paiement : rien n&apos;est débité avant.</p>
              <textarea id="availability" rows={3} className="input" value={availability} onChange={(e) => setAvailability(e.target.value)} placeholder="Ex. mercredi après 14 h, samedi matin" aria-describedby="availability-hint" {...err("availability")} />
              <E k="availability" />
            </div>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-5">
          {prefill && prefill.participants.length > 0 && (
            <div>
              <label htmlFor="existing" className="label">Participant déjà connu</label>
              <select id="existing" className="input" value={existingId} onChange={(e) => pickExisting(e.target.value)}>
                <option value="">Nouveau participant</option>
                {prefill.participants.map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName}</option>)}
              </select>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <Field id="firstName" label="Prénom du participant" value={p.firstName} onChange={(v) => setP({ ...p, firstName: v })} autoComplete="off" err={err} E={E} />
            <Field id="lastName" label="Nom du participant" value={p.lastName} onChange={(v) => setP({ ...p, lastName: v })} autoComplete="off" err={err} E={E} />
            <Field id="birthDate" label="Date de naissance" type="date" value={p.birthDate} onChange={(v) => setP({ ...p, birthDate: v })} err={err} E={E} />
          </div>
          {minor === false && (
            <>
              <p className="hint">Participant majeur : vos coordonnées servent au dossier et à la licence.</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field id="email" label="Email" type="email" value={p.email} onChange={(v) => setP({ ...p, email: v })} autoComplete="email" err={err} E={E} />
                <Field id="phone" label="Téléphone" type="tel" value={p.phone} onChange={(v) => setP({ ...p, phone: v })} autoComplete="tel" err={err} E={E} />
              </div>
              <AddressFields prefix="" value={p.address} onChange={(a) => setP({ ...p, address: a })} err={err} E={E} legend="Adresse postale" />
            </>
          )}
          {minor && (
            <>
              <fieldset className="rounded-xl border border-club-surface2 p-4 space-y-3">
                <legend className="px-1 font-semibold">Responsable légal</legend>
                <p className="hint">Aucun email ni téléphone n&apos;est demandé à l&apos;enfant.</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field id="g-firstName" label="Prénom" value={g.firstName} onChange={(v) => setG({ ...g, firstName: v })} autoComplete="given-name" err={err} E={E} />
                  <Field id="g-lastName" label="Nom" value={g.lastName} onChange={(v) => setG({ ...g, lastName: v })} autoComplete="family-name" err={err} E={E} />
                  <Field id="g-relationship" label="Lien avec l'enfant" value={g.relationship} onChange={(v) => setG({ ...g, relationship: v })} placeholder="Mère, père, tuteur…" err={err} E={E} />
                  <Field id="g-email" label="Email" type="email" value={g.email} onChange={(v) => setG({ ...g, email: v })} autoComplete="email" err={err} E={E} />
                  <Field id="g-phone" label="Téléphone" type="tel" value={g.phone} onChange={(v) => setG({ ...g, phone: v })} autoComplete="tel" err={err} E={E} />
                </div>
                <AddressFields prefix="g-" value={g.address} onChange={(a) => setG({ ...g, address: a })} err={err} E={E} legend="Adresse du responsable légal" />
              </fieldset>
              <label className="flex items-center gap-3 min-h-[44px]">
                <input type="checkbox" className="h-5 w-5" checked={p.sameAddressAsGuardian} onChange={(e) => setP({ ...p, sameAddressAsGuardian: e.target.checked })} />
                <span>Même adresse que le responsable légal (adresse nécessaire à la licence)</span>
              </label>
              {!p.sameAddressAsGuardian && <AddressFields prefix="" value={p.address} onChange={(a) => setP({ ...p, address: a })} err={err} E={E} legend="Adresse du participant" />}
              <fieldset className="space-y-2">
                <legend className="label">Contact d&apos;urgence</legend>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field id="emergencyContactName" label="Nom" value={p.emergencyContactName} onChange={(v) => setP({ ...p, emergencyContactName: v })} err={err} E={E} />
                  <Field id="emergencyContactPhone" label="Téléphone" type="tel" value={p.emergencyContactPhone} onChange={(v) => setP({ ...p, emergencyContactPhone: v })} err={err} E={E} />
                </div>
                <E k="emergency" />
              </fieldset>
            </>
          )}
          {minor === false && (
            <fieldset className="space-y-2">
              <legend className="label">Contact d&apos;urgence (facultatif)</legend>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field id="emergencyContactName" label="Nom" value={p.emergencyContactName} onChange={(v) => setP({ ...p, emergencyContactName: v })} err={err} E={E} />
                <Field id="emergencyContactPhone" label="Téléphone" type="tel" value={p.emergencyContactPhone} onChange={(v) => setP({ ...p, emergencyContactPhone: v })} err={err} E={E} />
              </div>
            </fieldset>
          )}
          {minor === null && <p className="hint">Saisissez la date de naissance : le formulaire s&apos;adapte (adulte ou mineur avec responsable légal).</p>}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div>
            <label htmlFor="level" className="label">Niveau déclaré</label>
            <select id="level" className="input" value={level} onChange={(e) => setLevel(e.target.value)} {...err("level")}>
              <option value="">Choisir…</option>{offer.levels.map((l) => <option key={l}>{l}</option>)}
            </select>
            <p className="hint mt-1">Indication pour la constitution des groupes, pas une notation officielle.</p>
            <E k="level" />
          </div>
          <Field id="playtomic" label="Classement ou niveau Playtomic (facultatif)" value={playtomic} onChange={setPlaytomic} err={err} E={E} />

          {licenceApplies && (
            <fieldset className="space-y-2">
              <legend className="label">Licence {offer.licenceSport ?? ""} {offer.licenceRequirement === "REQUIRED" ? "(obligatoire)" : "(facultative)"}</legend>
              {([
                ["HAS_LICENCE", minor ? "Mon enfant possède déjà une licence pour la saison concernée" : "Je possède déjà une licence pour la saison concernée"],
                ["NO_LICENCE", minor ? "Mon enfant n'a pas de licence pour cette saison" : "Je n'ai pas de licence pour cette saison"],
                ["UNKNOWN", "Je ne sais pas — le club vérifiera avant toute facturation"],
              ] as const).map(([val, lbl]) => (
                <label key={val} className="flex items-start gap-3 min-h-[44px]">
                  <input type="radio" name="licence" className="mt-1 h-5 w-5" checked={licence.declaration === val} onChange={() => setLicence({ ...licence, declaration: val })} {...err("licence")} />
                  <span>{lbl}</span>
                </label>
              ))}
              <E k="licence" />
              {licence.declaration === "HAS_LICENCE" && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field id="licenceNumber" label="Numéro de licence" value={licence.number} onChange={(v) => setLicence({ ...licence, number: v })} err={err} E={E} />
                  <Field id="licenceType" label="Type de licence (facultatif)" value={licence.licenceType} onChange={(v) => setLicence({ ...licence, licenceType: v })} err={err} E={E} />
                  <p className="hint sm:col-span-2">Licence déclarée : statut « à vérifier » par le club.</p>
                </div>
              )}
              {licence.declaration === "NO_LICENCE" && offer.licenceRequirement === "OPTIONAL" && (
                <label className="flex items-center gap-3 min-h-[44px]"><input type="checkbox" className="h-5 w-5" checked={licence.wanted} onChange={(e) => setLicence({ ...licence, wanted: e.target.checked })} /> Je souhaite prendre la licence</label>
              )}
            </fieldset>
          )}

          {offer.options.some((o) => !o.variantIds?.length || o.variantIds.includes(variantId)) && (
            <fieldset className="space-y-2">
              <legend className="label">Options</legend>
              {offer.options.filter((o) => !o.variantIds?.length || o.variantIds.includes(variantId)).map((o) => {
                const unavailable = isDay && (!o.eligibleForDay || o.dayPriceCents === null);
                return (
                  <label key={o.code} className={`flex items-center gap-3 min-h-[44px] ${unavailable ? "opacity-60" : ""}`}>
                    <input type="checkbox" className="h-5 w-5" disabled={unavailable} checked={optionCodes.includes(o.code)}
                      onChange={(e) => setOptionCodes(e.target.checked ? [...optionCodes, o.code] : optionCodes.filter((x) => x !== o.code))} />
                    <span>{o.label} — {isDay ? (unavailable ? "non proposée à la journée" : `${euros(o.dayPriceCents)} / jour`) : `${euros(o.priceCents)}${o.unit === "WEEK" ? " / semaine" : ""}`}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
        </div>
      )}

      {step === 3 && estimate && (
        <div className="space-y-5">
          <div className="rounded-xl bg-club-ice p-4">
            <p className="font-semibold">{offer.title}</p>
            <p className="hint">{p.firstName} {p.lastName}{minor ? ` — responsable : ${g.firstName} ${g.lastName}` : ""}</p>
            <ul className="mt-3 text-sm divide-y divide-club-surface2">
              {estimate.lines.map(([l, v]) => <li key={l} className="flex justify-between py-1.5"><span>{l}</span><span className="font-semibold">{euros(v)}</span></li>)}
            </ul>
            <p className="mt-2 flex justify-between font-heading text-xl font-bold"><span>Total estimé</span><span>{euros(estimate.total)}</span></p>
            {licence.declaration === "UNKNOWN" && <p className="hint mt-1">Licence : le club vérifie votre situation avant toute facturation du supplément.</p>}
            <p className="hint mt-1">{direct ? "Le montant exact et les modalités de paiement sont confirmés à l'étape suivante." : "Aucun paiement maintenant : vous recevrez une proposition de groupe puis un lien de paiement."}</p>
          </div>
          {(offer.termsText || offer.cancellationPolicy) && (
            <details className="rounded-xl border border-club-surface2 p-3 text-sm">
              <summary className="cursor-pointer font-semibold">Conditions de l&apos;offre et annulation</summary>
              {offer.termsText && <p className="mt-2 whitespace-pre-line">{offer.termsText}</p>}
              {offer.cancellationPolicy && <p className="mt-2 whitespace-pre-line"><strong>Annulation : </strong>{offer.cancellationPolicy}</p>}
            </details>
          )}
          <fieldset className="space-y-2">
            <legend className="label">Engagements</legend>
            <Check id="terms" checked={consents.terms} onChange={(v) => setConsents({ ...consents, terms: v })} err={err} E={E}>
              J&apos;accepte les <a href="/conditions" target="_blank" className="underline">conditions d&apos;inscription</a> et les conditions de l&apos;offre.
            </Check>
            <Check id="privacyNotice" checked={consents.privacyNotice} onChange={(v) => setConsents({ ...consents, privacyNotice: v })} err={err} E={E}>
              J&apos;ai pris connaissance de l&apos;<a href="/confidentialite" target="_blank" className="underline">information sur la protection des données</a>.
            </Check>
            {minor && (
              <Check id="guardianAttestation" checked={consents.guardianAttestation} onChange={(v) => setConsents({ ...consents, guardianAttestation: v })} err={err} E={E}>
                J&apos;atteste être le responsable légal de l&apos;enfant ou être autorisé(e) à l&apos;inscrire.
              </Check>
            )}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="label">Choix facultatifs</legend>
            <Check id="marketing" checked={consents.marketing} onChange={(v) => setConsents({ ...consents, marketing: v })} err={err} E={E}>
              J&apos;accepte de recevoir les actualités et offres du club.
            </Check>
            <Check id="imageRights" checked={consents.imageRights} onChange={(v) => setConsents({ ...consents, imageRights: v })} err={err} E={E}>
              J&apos;autorise le club à utiliser des photos ou vidéos {minor ? "de l'enfant " : ""}prises lors des activités.
            </Check>
          </fieldset>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3 justify-between">
        {step > 0 ? <button type="button" className="btn-secondary" onClick={() => { setErrors({}); setStep(step - 1); }}>← Retour</button> : <span />}
        {step < 3 ? (
          <button type="button" className="btn-primary" onClick={next}>Continuer →</button>
        ) : (
          <button type="button" className="btn-primary" onClick={submit} disabled={submitting} aria-busy={submitting}>
            {submitting ? "Enregistrement…" : staffMode ? "Enregistrer l'inscription" : direct ? "Valider et passer au paiement" : "Envoyer ma demande"}
          </button>
        )}
      </div>
    </div>
  );
}

type ErrFn = (k: string) => Record<string, unknown>;
function Field({ id, label, value, onChange, type = "text", autoComplete, placeholder, err, E }: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete?: string; placeholder?: string; err: ErrFn; E: (p: { k: string }) => React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} type={type} className="input" value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} placeholder={placeholder} {...err(id)} />
      <E k={id} />
    </div>
  );
}
function AddressFields({ prefix, value, onChange, err, E, legend }: { prefix: string; value: Address; onChange: (a: Address) => void; err: ErrFn; E: (p: { k: string }) => React.ReactNode; legend: string }) {
  return (
    <fieldset className="space-y-3">
      <legend className="label">{legend}</legend>
      <Field id={`${prefix}street`} label="Rue" value={value.street} onChange={(v) => onChange({ ...value, street: v })} autoComplete="address-line1" err={err} E={E} />
      <Field id={`${prefix}street2`} label="Complément (facultatif)" value={value.street2} onChange={(v) => onChange({ ...value, street2: v })} autoComplete="address-line2" err={err} E={E} />
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Field id={`${prefix}postalCode`} label="Code postal" value={value.postalCode} onChange={(v) => onChange({ ...value, postalCode: v })} autoComplete="postal-code" err={err} E={E} />
        <Field id={`${prefix}city`} label="Ville" value={value.city} onChange={(v) => onChange({ ...value, city: v })} autoComplete="address-level2" err={err} E={E} />
        <Field id={`${prefix}country`} label="Pays" value={value.country} onChange={(v) => onChange({ ...value, country: v })} autoComplete="country-name" err={err} E={E} />
      </div>
    </fieldset>
  );
}
function Check({ id, checked, onChange, children, err, E }: { id: string; checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; err: ErrFn; E: (p: { k: string }) => React.ReactNode }) {
  return (
    <div>
      <label className="flex items-start gap-3 min-h-[44px]">
        <input id={id} type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} {...err(id)} />
        <span>{children}</span>
      </label>
      <E k={id} />
    </div>
  );
}
