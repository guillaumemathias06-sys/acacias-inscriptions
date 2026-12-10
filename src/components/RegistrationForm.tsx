"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Comp = { sport: string; label: string; minutes?: number };
export type FormOffer = {
  slug: string; title: string; kind: string; audience?: string; placementMode: string; licenceRequirement: string; licenceSport: string | null; levels: string[];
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
  loggedIn?: boolean;
  accountEmail?: string;
  participants: { id: string; firstName: string; lastName: string; birthDate: string; email: string; phone: string; address: Address; emergencyContactName: string; emergencyContactPhone: string }[];
  guardian: { firstName: string; lastName: string; relationship: string; email: string; phone: string; address: Address } | null;
};

type Person = {
  key: string; existingId: string; firstName: string; lastName: string; birthDate: string;
  variantId: string; groupIds: string[]; dates: string[]; availability: string;
  level: string; playtomic: string; optionCodes: string[];
  licence: { declaration: "" | "HAS_LICENCE" | "NO_LICENCE" | "UNKNOWN"; number: string; licenceType: string; wanted: boolean };
};

const emptyAddress: Address = { street: "", street2: "", postalCode: "", city: "", country: "France" };
const euros = (c: number | null) => (c === null ? "À renseigner" : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100));
const fmtDay = (d: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
function ageOn(birth: string, ref: string) {
  const [by, bm, bd] = birth.split("-").map(Number); const [ry, rm, rd] = ref.split("-").map(Number);
  let a = ry - by; if (rm < bm || (rm === bm && rd < bd)) a--; return a;
}
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^[+0-9 ().-]{8,20}$/;
const CP_RE = /^[0-9A-Za-z \-]{3,10}$/;
let seq = 0;
const newPerson = (lastName = "", variantId = ""): Person => ({
  key: `p${Date.now()}${seq++}`, existingId: "", firstName: "", lastName, birthDate: "", variantId, groupIds: [], dates: [], availability: "",
  level: "", playtomic: "", optionCodes: [], licence: { declaration: "", number: "", licenceType: "", wanted: false },
});

export function RegistrationForm({ offer, prefill, source, staffMode = false }: { offer: FormOffer; prefill: Prefill | null; source: { src?: string; campaign?: string }; staffMode?: boolean }) {
  const router = useRouter();
  const forChildren = offer.audience !== "ADULT";
  const loggedIn = !!prefill?.loggedIn || staffMode;
  const STEPS = [forChildren ? "Responsable légal" : "Vos coordonnées", forChildren ? "Enfants" : "Participant", "Récapitulatif"];
  const storageKey = `acacias-draft2-${offer.slug}`;
  const defaultVariant = offer.variants.length === 1 ? offer.variants[0].id : "";

  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<{ message: string; code?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const adultSelf = !forChildren ? prefill?.participants.find((x) => ageOn(x.birthDate, todayIso()) >= 18) : undefined;
  const [contact, setContact] = useState(() => {
    const g = prefill?.guardian;
    if (forChildren && g) return { firstName: g.firstName, lastName: g.lastName, relationship: g.relationship, email: g.email, phone: g.phone, address: g.address };
    if (adultSelf) return { firstName: adultSelf.firstName, lastName: adultSelf.lastName, relationship: "", email: adultSelf.email, phone: adultSelf.phone, address: adultSelf.address };
    return { firstName: "", lastName: "", relationship: "", email: prefill?.accountEmail ?? "", phone: "", address: { ...emptyAddress } };
  });
  const [password, setPassword] = useState({ p1: "", p2: "" });
  const firstChild = prefill?.participants.find((x) => ageOn(x.birthDate, todayIso()) < 18);
  const [emergency, setEmergency] = useState({ name: firstChild?.emergencyContactName ?? adultSelf?.emergencyContactName ?? "", phone: firstChild?.emergencyContactPhone ?? adultSelf?.emergencyContactPhone ?? "" });
  const [people, setPeople] = useState<Person[]>(() => [{ ...newPerson("", defaultVariant), ...(adultSelf ? { existingId: adultSelf.id, firstName: adultSelf.firstName, lastName: adultSelf.lastName, birthDate: adultSelf.birthDate } : {}) }]);
  const [consents, setConsents] = useState({ terms: false, privacyNotice: false, guardianAttestation: false, marketing: false, imageRights: false });

  // Brouillon local (sans mot de passe) : reprise après rechargement
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) { const d = JSON.parse(raw); if (d.contact && !loggedIn) setContact(d.contact); if (d.people?.length) setPeople(d.people); if (d.emergency) setEmergency(d.emergency); }
    } catch { /* stockage indisponible */ }
  }, [storageKey, loggedIn]);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify({ contact, people, emergency })); } catch { /* ignore */ } }, [storageKey, contact, people, emergency]);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    headingRef.current?.focus();
  }, [step]);

  const direct = offer.placementMode === "DIRECT";
  const licenceApplies = offer.licenceRequirement === "REQUIRED" || offer.licenceRequirement === "OPTIONAL";
  const variantOf = (p: Person) => offer.variants.find((v) => v.id === p.variantId);
  const compsOf = (p: Person) => variantOf(p)?.components ?? [];
  const groupsFor = (p: Person, c: Comp) => offer.groups.filter((gr) => gr.variantIds.includes(p.variantId) && (!gr.sport || gr.sport === c.sport));
  const optionsFor = (p: Person) => offer.options.filter((o) => !o.variantIds?.length || o.variantIds.includes(p.variantId));
  const update = (key: string, patch: Partial<Person>) => setPeople((ps) => ps.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  // Places restantes en tenant compte des autres enfants du même envoi
  const takenBySiblings = (gid: string, exceptKey: string) => people.filter((x) => x.key !== exceptKey && x.groupIds.includes(gid)).length;

  function estimate(p: Person) {
    const v = variantOf(p); if (!v) return null;
    const isDay = v.unit === "DAY"; const qty = isDay ? p.dates.length : 1;
    const lines: [string, number | null][] = [[`${v.label}${isDay ? ` × ${qty} jour(s)` : ""}`, v.priceCents === null ? null : v.priceCents * qty]];
    for (const code of p.optionCodes) {
      const o = optionsFor(p).find((x) => x.code === code); if (!o) continue;
      lines.push([o.label, isDay ? (o.dayPriceCents === null ? null : o.dayPriceCents * qty) : o.priceCents]);
    }
    if (licenceApplies && p.licence.declaration === "NO_LICENCE" && (offer.licenceRequirement === "REQUIRED" || p.licence.wanted) && p.birthDate && offer.ageReferenceDate) {
      const age = ageOn(p.birthDate, offer.ageReferenceDate);
      const r = offer.licenceRates.find((x) => (x.minAge === null || age >= x.minAge) && (x.maxAge === null || age <= x.maxAge));
      lines.push([`Licence${r ? ` (${r.label})` : ""}`, r?.amountCents ?? null]);
    }
    const total = lines.some(([, x]) => x === null) ? null : lines.reduce((s, [, x]) => s + (x ?? 0), 0);
    return { lines, total };
  }
  const grandTotal = useMemo(() => {
    const ts = people.map((p) => estimate(p)?.total ?? null);
    return ts.some((t) => t === null) ? null : ts.reduce((s, t) => s! + t!, 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people]);

  function validate(s: number) {
    const e: Record<string, string> = {};
    if (s === 0) {
      if (!contact.firstName.trim()) e["c-firstName"] = "Prénom obligatoire.";
      if (!contact.lastName.trim()) e["c-lastName"] = "Nom obligatoire.";
      if (forChildren && !contact.relationship.trim()) e["c-relationship"] = "Lien avec l'enfant obligatoire.";
      if (!EMAIL_RE.test(contact.email)) e["c-email"] = "Adresse email valide obligatoire.";
      if (!PHONE_RE.test(contact.phone)) e["c-phone"] = "Téléphone valide obligatoire.";
      if (!contact.address.street.trim()) e["c-street"] = "Rue obligatoire.";
      if (!CP_RE.test(contact.address.postalCode)) e["c-postalCode"] = "Code postal valide obligatoire.";
      if (!contact.address.city.trim()) e["c-city"] = "Ville obligatoire.";
      if (!loggedIn) {
        if (password.p1.length < 8 || !/[A-Za-zÀ-ÿ]/.test(password.p1) || !/\d/.test(password.p1)) e["pwd1"] = "Mot de passe : 8 caractères minimum, avec au moins une lettre et un chiffre.";
        else if (password.p1 !== password.p2) e["pwd2"] = "Les deux mots de passe sont différents.";
      }
      if (forChildren && (!emergency.name.trim() || !PHONE_RE.test(emergency.phone))) e["emergency"] = "Contact d'urgence (nom et téléphone) obligatoire.";
    }
    if (s === 1) {
      people.forEach((p, i) => {
        const who = forChildren ? `Enfant ${i + 1}` : "Participant";
        const k = (f: string) => `${p.key}-${f}`;
        const last = p.lastName || (forChildren ? contact.lastName : "");
        if (!p.firstName.trim()) e[k("firstName")] = `${who} : prénom obligatoire.`;
        if (!last.trim()) e[k("lastName")] = `${who} : nom obligatoire.`;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) || p.birthDate >= todayIso()) e[k("birthDate")] = `${who} : date de naissance valide obligatoire.`;
        else if (forChildren && ageOn(p.birthDate, todayIso()) >= 18) e[k("birthDate")] = `${who} : participant majeur, utilisez une offre adulte.`;
        else if (!forChildren && ageOn(p.birthDate, todayIso()) < 18) e[k("birthDate")] = `${who} : pour un mineur, utilisez une offre enfants (avec responsable légal).`;
        const v = variantOf(p);
        if (!v) e[k("variant")] = `${who} : choisissez une formule.`;
        if (v && direct) compsOf(p).forEach((c, ci) => { if (!p.groupIds[ci]) e[k(`group-${ci}`)] = `${who} : choisissez un créneau (${c.label}).`; });
        if (v?.unit === "DAY" && p.dates.length === 0) e[k("dates")] = `${who} : choisissez au moins une date.`;
        if (!direct && !p.availability.trim()) e[k("availability")] = `${who} : indiquez les disponibilités.`;
        if (!p.level) e[k("level")] = `${who} : indiquez un niveau (ou « Je ne sais pas »).`;
        if (licenceApplies && !p.licence.declaration) e[k("licence")] = `${who} : indiquez la situation de licence.`;
        if (p.licence.declaration === "HAS_LICENCE" && !p.licence.number.trim()) e[k("licenceNumber")] = `${who} : numéro de licence obligatoire.`;
      });
    }
    if (s === 2) {
      if (!consents.terms) e.terms = "Vous devez accepter les conditions d'inscription.";
      if (!consents.privacyNotice) e.privacyNotice = "Merci de confirmer avoir pris connaissance de l'information de confidentialité.";
      if (forChildren && !consents.guardianAttestation) e.guardianAttestation = "Attestation de responsabilité légale obligatoire.";
    }
    setErrors(e);
    if (Object.keys(e).length) setTimeout(() => summaryRef.current?.focus(), 0);
    return Object.keys(e).length === 0;
  }

  async function submit() {
    if (!validate(2)) return;
    setSubmitting(true); setServerError(null);
    const addr = { ...contact.address, street2: contact.address.street2 || undefined };
    const body = {
      offerSlug: offer.slug,
      account: loggedIn ? undefined : { password: password.p1 },
      guardian: forChildren ? { firstName: contact.firstName, lastName: contact.lastName, relationship: contact.relationship, email: contact.email, phone: contact.phone, address: addr } : undefined,
      participants: people.map((p) => {
        const v = variantOf(p);
        const lastName = p.lastName || (forChildren ? contact.lastName : "");
        return {
          variantId: p.variantId, groupIds: direct ? p.groupIds.slice(0, compsOf(p).length) : [], selectedDates: v?.unit === "DAY" ? p.dates : [],
          availability: direct ? undefined : p.availability, existingParticipantId: p.existingId || undefined,
          participant: forChildren
            ? { firstName: p.firstName, lastName, birthDate: p.birthDate, email: "", phone: "", sameAddressAsGuardian: true, emergencyContactName: emergency.name, emergencyContactPhone: emergency.phone }
            : { firstName: p.firstName, lastName, birthDate: p.birthDate, email: contact.email, phone: contact.phone, address: addr, sameAddressAsGuardian: false, emergencyContactName: emergency.name || undefined, emergencyContactPhone: emergency.phone || "" },
          declaredLevel: p.level, playtomicLevel: p.playtomic || undefined,
          licence: licenceApplies ? { declaration: p.licence.declaration, number: p.licence.number || undefined, licenceType: p.licence.licenceType || undefined, wanted: p.licence.wanted } : undefined,
          optionCodes: p.optionCodes,
        };
      }),
      consents, source: staffMode ? { src: "club" } : source,
    };
    try {
      const res = await fetch("/api/registrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setServerError({ message: data.error ?? "L'inscription n'a pas pu être enregistrée. Réessayez.", code: data.code }); setSubmitting(false); setTimeout(() => summaryRef.current?.focus(), 0); return; }
      try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
      if (staffMode) router.push(`/admin/inscriptions/${data.registrationIds[0]}#encaisser`);
      else router.push(`/inscription/recapitulatif?ids=${(data.registrationIds as string[]).join(",")}`);
      router.refresh();
    } catch {
      setServerError({ message: "Connexion interrompue. Votre saisie est conservée : réessayez." }); setSubmitting(false);
    }
  }

  const next = () => { if (validate(step)) setStep(step + 1); };
  const err = (k: string) => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `err-${k}` } : {});
  const E = ({ k }: { k: string }) => (errors[k] ? <p id={`err-${k}`} className="error-text"><span aria-hidden="true">✕ </span>{errors[k]}</p> : null);
  const known = (prefill?.participants ?? []).filter((x) => (forChildren ? ageOn(x.birthDate, todayIso()) < 18 : ageOn(x.birthDate, todayIso()) >= 18));

  return (
    <div className="card" id="inscription">
      <ol className="flex gap-1 mb-5" aria-label="Étapes de l'inscription">
        {[...STEPS, "Règlement"].map((s, i) => (
          <li key={s} className="flex-1" aria-current={i === step ? "step" : undefined}>
            <span className={`block h-1.5 rounded-full ${i <= step ? "bg-club-blue" : "bg-club-surface2"}`} aria-hidden="true" />
            <span className={`mt-1 text-xs ${i === step ? "block font-semibold text-club-ink" : "hidden sm:block text-club-muted"}`}>{i + 1}. {s}</span>
          </li>
        ))}
      </ol>
      <h2 ref={headingRef} tabIndex={-1} className="font-heading text-2xl font-bold mb-4 focus:outline-none">{STEPS[step]}</h2>

      <div ref={summaryRef} tabIndex={-1} aria-live="assertive">
        {(Object.keys(errors).length > 0 || serverError) && (
          <div role="alert" className="mb-4 rounded-xl border border-[#F0A7A0] bg-[#FDECEA] p-3 text-sm">
            <p className="font-semibold text-[color:var(--danger)]"><span aria-hidden="true">✕ </span>{serverError?.message ?? "Merci de corriger les champs signalés :"}</p>
            {serverError?.code === "ACCOUNT_EXISTS" && <p className="mt-1"><a className="underline font-semibold" href={`/compte/connexion?suite=/offres/${offer.slug}`}>Se connecter</a> · <a className="underline" href="/compte/mot-de-passe-oublie">Mot de passe oublié</a></p>}
            {!serverError && <ul className="list-disc pl-5">{[...new Set(Object.values(errors))].map((m) => <li key={m}>{m}</li>)}</ul>}
          </div>
        )}
      </div>

      {step === 0 && (
        <div className="space-y-5">
          {!loggedIn && (
            <p className="text-sm rounded-xl bg-club-ice p-3">Déjà un compte aux Acacias ? <a className="underline font-semibold" href={`/compte/connexion?suite=/offres/${offer.slug}`}>Connectez-vous</a> : vos informations seront pré-remplies.</p>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <Field id="c-firstName" label="Prénom" value={contact.firstName} onChange={(v) => setContact({ ...contact, firstName: v })} autoComplete="given-name" err={err} E={E} />
            <Field id="c-lastName" label="Nom" value={contact.lastName} onChange={(v) => setContact({ ...contact, lastName: v })} autoComplete="family-name" err={err} E={E} />
            {forChildren && <Field id="c-relationship" label="Lien avec l'enfant" value={contact.relationship} onChange={(v) => setContact({ ...contact, relationship: v })} placeholder="Mère, père, tuteur…" err={err} E={E} />}
            <Field id="c-email" label="Email" type="email" value={contact.email} onChange={(v) => setContact({ ...contact, email: v })} autoComplete="email" err={err} E={E} />
            <Field id="c-phone" label="Téléphone" type="tel" value={contact.phone} onChange={(v) => setContact({ ...contact, phone: v })} autoComplete="tel" err={err} E={E} />
          </div>
          <AddressFields prefix="c-" value={contact.address} onChange={(a) => setContact({ ...contact, address: a })} err={err} E={E} legend={forChildren ? "Adresse (utilisée aussi pour la licence des enfants)" : "Adresse postale"} />
          <fieldset className="space-y-2">
            <legend className="label">Contact d&apos;urgence{forChildren ? "" : " (facultatif)"}</legend>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field id="em-name" label="Nom" value={emergency.name} onChange={(v) => setEmergency({ ...emergency, name: v })} err={err} E={E} />
              <Field id="em-phone" label="Téléphone" type="tel" value={emergency.phone} onChange={(v) => setEmergency({ ...emergency, phone: v })} err={err} E={E} />
            </div>
            <E k="emergency" />
          </fieldset>
          {!loggedIn && (
            <fieldset className="rounded-xl border border-club-surface2 p-4 space-y-3">
              <legend className="px-1 font-semibold">Créez votre mot de passe</legend>
              <p className="hint">Votre compte sera créé avec l&apos;email ci-dessus : la prochaine fois, connectez-vous et vos coordonnées seront déjà remplies.</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field id="pwd1" label="Mot de passe" type="password" value={password.p1} onChange={(v) => setPassword({ ...password, p1: v })} autoComplete="new-password" err={err} E={E} />
                <Field id="pwd2" label="Confirmer" type="password" value={password.p2} onChange={(v) => setPassword({ ...password, p2: v })} autoComplete="new-password" err={err} E={E} />
              </div>
              <p className="hint">8 caractères minimum, avec au moins une lettre et un chiffre.</p>
            </fieldset>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-6">
          {people.map((p, i) => {
            const k = (f: string) => `${p.key}-${f}`;
            const v = variantOf(p);
            const isDay = v?.unit === "DAY";
            const est = estimate(p);
            return (
              <section key={p.key} className="rounded-2xl border-2 border-club-surface2 p-4 space-y-4" aria-labelledby={`h-${p.key}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`h-${p.key}`} className="font-heading text-xl font-bold">{forChildren ? `Enfant ${i + 1}` : "Participant"}{p.firstName ? ` — ${p.firstName}` : ""}</h3>
                  {people.length > 1 && <button type="button" className="btn-danger btn-sm" onClick={() => setPeople(people.filter((x) => x.key !== p.key))}>Retirer</button>}
                </div>
                {known.length > 0 && (
                  <div>
                    <label htmlFor={k("existing")} className="label">{forChildren ? "Enfant déjà enregistré" : "Personne déjà enregistrée"}</label>
                    <select id={k("existing")} className="input" value={p.existingId} onChange={(e) => {
                      const x = known.find((c) => c.id === e.target.value);
                      update(p.key, x ? { existingId: x.id, firstName: x.firstName, lastName: x.lastName, birthDate: x.birthDate } : { existingId: "" });
                    }}>
                      <option value="">Nouvelle personne</option>
                      {known.map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName}</option>)}
                    </select>
                  </div>
                )}
                <div className="grid sm:grid-cols-3 gap-3">
                  <Field id={k("firstName")} label="Prénom" value={p.firstName} onChange={(val) => update(p.key, { firstName: val })} autoComplete="off" err={err} E={E} />
                  <Field id={k("lastName")} label="Nom" value={p.lastName || (forChildren ? contact.lastName : "")} onChange={(val) => update(p.key, { lastName: val })} autoComplete="off" err={err} E={E} />
                  <Field id={k("birthDate")} label="Date de naissance" type="date" value={p.birthDate} onChange={(val) => update(p.key, { birthDate: val })} err={err} E={E} />
                </div>

                <fieldset>
                  <legend className="label">Formule</legend>
                  <div className="grid gap-2">
                    {offer.variants.map((ov) => (
                      <label key={ov.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${p.variantId === ov.id ? "border-club-blue bg-club-ice" : "border-club-surface2"}`}>
                        <input type="radio" name={k("variant")} className="mt-1 h-5 w-5" checked={p.variantId === ov.id} onChange={() => update(p.key, { variantId: ov.id, groupIds: [], dates: [], optionCodes: [] })} {...err(k("variant"))} />
                        <span className="flex-1"><span className="font-semibold">{ov.label}</span>{ov.format && <span className="block hint">{ov.format}</span>}{ov.note && <span className="block hint">{ov.note}</span>}</span>
                        <span className="font-heading font-bold whitespace-nowrap">{euros(ov.priceCents)}</span>
                      </label>
                    ))}
                  </div>
                  <E k={k("variant")} />
                </fieldset>

                {v && direct && compsOf(p).map((c, ci) => {
                  const opts = groupsFor(p, c);
                  return (
                    <fieldset key={ci}>
                      <legend className="label">{compsOf(p).length > 1 ? `Créneau — ${c.label}` : "Créneau"}</legend>
                      {opts.length === 0 ? <p className="hint">Aucun créneau ouvert pour le moment.</p> : (
                        <div className="grid gap-2">
                          {opts.map((gr) => {
                            const left = gr.remaining === null ? null : Math.max(0, gr.remaining - takenBySiblings(gr.id, p.key));
                            return (
                              <label key={gr.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${p.groupIds[ci] === gr.id ? "border-club-blue bg-club-ice" : "border-club-surface2"}`}>
                                <input type="radio" name={k(`group-${ci}`)} className="mt-1 h-5 w-5" checked={p.groupIds[ci] === gr.id}
                                  onChange={() => { const n = [...p.groupIds]; n[ci] = gr.id; update(p.key, { groupIds: n, dates: [] }); }} {...err(k(`group-${ci}`))} />
                                <span className="flex-1">
                                  <span className="font-semibold">{gr.name}{gr.level ? ` — ${gr.level}` : ""}</span>
                                  <span className="block hint">{[gr.periodLabel, gr.schedule, gr.location].filter(Boolean).join(" · ")}</span>
                                  <span className="block hint">{gr.sessionCount ? `${gr.sessionCount} séance(s), du ${fmtDay(gr.firstDate!)} au ${fmtDay(gr.lastDate!)}` : "Calendrier à venir"}</span>
                                </span>
                                {left !== null && <span className={`text-sm font-semibold whitespace-nowrap ${left === 0 ? "text-[color:var(--danger)]" : "text-club-deep"}`}>{left === 0 ? "Complet" : `${left} place(s)`}</span>}
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <E k={k(`group-${ci}`)} />
                    </fieldset>
                  );
                })}

                {v && isDay && p.groupIds[0] && (
                  <fieldset>
                    <legend className="label">Dates</legend>
                    <div className="flex flex-wrap gap-2">
                      {offer.groups.find((x) => x.id === p.groupIds[0])?.days.map((d) => {
                        const on = p.dates.includes(d.date); const full = d.remaining === 0;
                        return (
                          <label key={d.date} className={`inline-flex items-center gap-2 rounded-full border px-3 min-h-[44px] ${on ? "border-club-blue bg-club-ice" : "border-club-surface2"} ${full ? "opacity-60" : "cursor-pointer"}`}>
                            <input type="checkbox" className="h-5 w-5" disabled={full && !on} checked={on} onChange={() => update(p.key, { dates: on ? p.dates.filter((x) => x !== d.date) : [...p.dates, d.date].sort() })} {...err(k("dates"))} />
                            {fmtDay(d.date)}{full ? " (complet)" : ""}
                          </label>
                        );
                      })}
                    </div>
                    <E k={k("dates")} />
                  </fieldset>
                )}

                {!direct && (
                  <div>
                    <label htmlFor={k("availability")} className="label">Disponibilités</label>
                    <p id={`${k("availability")}-hint`} className="hint mb-1">La direction sportive constitue les groupes selon le niveau et les disponibilités. Rien n&apos;est débité avant la proposition de groupe.</p>
                    <textarea id={k("availability")} rows={2} className="input" value={p.availability} onChange={(e) => update(p.key, { availability: e.target.value })} placeholder="Ex. mercredi après 14 h, samedi matin" aria-describedby={`${k("availability")}-hint`} {...err(k("availability"))} />
                    {i > 0 && !p.availability && people[0].availability && <button type="button" className="text-sm underline mt-1" onClick={() => update(p.key, { availability: people[0].availability })}>Mêmes disponibilités que {people[0].firstName || "l'enfant 1"}</button>}
                    <E k={k("availability")} />
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={k("level")} className="label">Niveau déclaré</label>
                    <select id={k("level")} className="input" value={p.level} onChange={(e) => update(p.key, { level: e.target.value })} {...err(k("level"))}>
                      <option value="">Choisir…</option>{offer.levels.map((l) => <option key={l}>{l}</option>)}
                    </select>
                    <E k={k("level")} />
                  </div>
                  <Field id={k("playtomic")} label="Niveau Playtomic (facultatif)" value={p.playtomic} onChange={(val) => update(p.key, { playtomic: val })} err={err} E={E} />
                </div>

                {licenceApplies && (
                  <fieldset className="space-y-1">
                    <legend className="label">Licence {offer.licenceRequirement === "REQUIRED" ? "(obligatoire)" : "(facultative)"}</legend>
                    {([
                      ["HAS_LICENCE", forChildren ? "Possède déjà une licence pour la saison" : "Je possède déjà une licence pour la saison"],
                      ["NO_LICENCE", forChildren ? "N'a pas de licence pour cette saison" : "Je n'ai pas de licence pour cette saison"],
                      ["UNKNOWN", "Je ne sais pas — le club vérifiera avant toute facturation"],
                    ] as const).map(([val, lbl]) => (
                      <label key={val} className="flex items-start gap-3 min-h-[40px]">
                        <input type="radio" name={k("licence")} className="mt-1 h-5 w-5" checked={p.licence.declaration === val} onChange={() => update(p.key, { licence: { ...p.licence, declaration: val } })} {...err(k("licence"))} />
                        <span>{lbl}</span>
                      </label>
                    ))}
                    <E k={k("licence")} />
                    {p.licence.declaration === "HAS_LICENCE" && (
                      <div className="grid sm:grid-cols-2 gap-3">
                        <Field id={k("licenceNumber")} label="Numéro de licence" value={p.licence.number} onChange={(val) => update(p.key, { licence: { ...p.licence, number: val } })} err={err} E={E} />
                        <Field id={k("licenceType")} label="Type (facultatif)" value={p.licence.licenceType} onChange={(val) => update(p.key, { licence: { ...p.licence, licenceType: val } })} err={err} E={E} />
                      </div>
                    )}
                    {p.licence.declaration === "NO_LICENCE" && offer.licenceRequirement === "OPTIONAL" && (
                      <label className="flex items-center gap-3 min-h-[40px]"><input type="checkbox" className="h-5 w-5" checked={p.licence.wanted} onChange={(e) => update(p.key, { licence: { ...p.licence, wanted: e.target.checked } })} /> Prendre la licence</label>
                    )}
                  </fieldset>
                )}

                {v && optionsFor(p).length > 0 && (
                  <fieldset className="space-y-1">
                    <legend className="label">Options</legend>
                    {optionsFor(p).map((o) => {
                      const unavailable = isDay && (!o.eligibleForDay || o.dayPriceCents === null);
                      return (
                        <label key={o.code} className={`flex items-center gap-3 min-h-[40px] ${unavailable ? "opacity-60" : ""}`}>
                          <input type="checkbox" className="h-5 w-5" disabled={unavailable} checked={p.optionCodes.includes(o.code)}
                            onChange={(e) => update(p.key, { optionCodes: e.target.checked ? [...p.optionCodes, o.code] : p.optionCodes.filter((x) => x !== o.code) })} />
                          <span>{o.label} — {isDay ? (unavailable ? "non proposée à la journée" : `${euros(o.dayPriceCents)} / jour`) : `${euros(o.priceCents)}${o.unit === "WEEK" ? " / semaine" : ""}`}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                )}
                {est && <p className="text-sm text-right">Sous-total : <strong>{euros(est.total)}</strong></p>}
              </section>
            );
          })}
          {forChildren && people.length < 8 && (
            <button type="button" className="btn-secondary w-full" onClick={() => setPeople([...people, newPerson(contact.lastName, people[people.length - 1]?.variantId || defaultVariant)])}>
              + Ajouter un enfant
            </button>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div className="rounded-xl bg-club-ice p-4">
            <p className="font-semibold">{offer.title}</p>
            <p className="hint">{forChildren ? "Responsable : " : ""}{contact.firstName} {contact.lastName} · {contact.email}</p>
            {people.map((p) => {
              const est = estimate(p);
              return (
                <div key={p.key} className="mt-3">
                  <p className="font-semibold">{p.firstName} {p.lastName || (forChildren ? contact.lastName : "")}</p>
                  <ul className="text-sm divide-y divide-club-surface2">
                    {est?.lines.map(([l, x]) => <li key={l} className="flex justify-between py-1"><span>{l}</span><span className="font-semibold">{euros(x)}</span></li>)}
                  </ul>
                  {p.licence.declaration === "UNKNOWN" && <p className="hint">Licence : vérification par le club avant facturation.</p>}
                </div>
              );
            })}
            <p className="mt-3 flex justify-between font-heading text-xl font-bold border-t border-club-sky pt-2"><span>Total estimé{people.length > 1 ? ` (${people.length} inscriptions)` : ""}</span><span>{euros(grandTotal)}</span></p>
            <p className="hint mt-1">{direct ? "Le montant exact et le règlement sont confirmés à l'étape suivante." : "Aucun paiement maintenant : le club vous proposera un groupe, puis un lien pour valider."}</p>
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
            <Check id="terms" checked={consents.terms} onChange={(x) => setConsents({ ...consents, terms: x })} err={err} E={E}>J&apos;accepte les <a href="/conditions" target="_blank" className="underline">conditions d&apos;inscription</a> et les conditions de l&apos;offre.</Check>
            <Check id="privacyNotice" checked={consents.privacyNotice} onChange={(x) => setConsents({ ...consents, privacyNotice: x })} err={err} E={E}>J&apos;ai pris connaissance de l&apos;<a href="/confidentialite" target="_blank" className="underline">information sur la protection des données</a>.</Check>
            {forChildren && <Check id="guardianAttestation" checked={consents.guardianAttestation} onChange={(x) => setConsents({ ...consents, guardianAttestation: x })} err={err} E={E}>J&apos;atteste être le responsable légal {people.length > 1 ? "des enfants inscrits" : "de l'enfant"} ou être autorisé(e) à {people.length > 1 ? "les inscrire" : "l'inscrire"}.</Check>}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="label">Choix facultatifs</legend>
            <Check id="marketing" checked={consents.marketing} onChange={(x) => setConsents({ ...consents, marketing: x })} err={err} E={E}>J&apos;accepte de recevoir les actualités et offres du club.</Check>
            <Check id="imageRights" checked={consents.imageRights} onChange={(x) => setConsents({ ...consents, imageRights: x })} err={err} E={E}>J&apos;autorise le club à utiliser des photos ou vidéos {forChildren ? "des enfants " : ""}prises lors des activités.</Check>
          </fieldset>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3 justify-between">
        {step > 0 ? <button type="button" className="btn-secondary" onClick={() => { setErrors({}); setServerError(null); setStep(step - 1); }}>← Retour</button> : <span />}
        {step < 2 ? (
          <button type="button" className="btn-primary" onClick={next}>Continuer →</button>
        ) : (
          <button type="button" className="btn-primary" onClick={submit} disabled={submitting} aria-busy={submitting}>
            {submitting ? "Enregistrement…" : staffMode ? "Enregistrer" : direct ? "Valider et passer au règlement" : people.length > 1 ? "Envoyer les demandes" : "Envoyer ma demande"}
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
