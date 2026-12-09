"use client";
import { useState } from "react";

export function InterestForm({ offerSlug, offerTitle }: { offerSlug: string; offerTitle: string }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState("sending");
    const fd = new FormData(e.currentTarget);
    const res = await fetch("/api/interest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ offerSlug, ...Object.fromEntries(fd) }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) setState("done"); else { setState("error"); setMsg(d.error ?? "Envoi impossible."); }
  }
  if (state === "done") return <div className="card" role="status"><p className="font-heading text-xl font-bold">Merci !</p><p className="mt-2">Nous vous préviendrons dès que les dates et tarifs de « {offerTitle} » seront connus. Aucune réservation n&apos;est enregistrée et aucun paiement n&apos;est demandé.</p></div>;
  return (
    <form id="interet" onSubmit={onSubmit} className="card space-y-4">
      <h2 className="font-heading text-2xl font-bold">Être informé</h2>
      <p className="hint">Dates et tarifs à venir. Laissez vos coordonnées : ce n&apos;est pas une réservation.</p>
      {state === "error" && <p role="alert" className="error-text">✕ {msg}</p>}
      <div><label htmlFor="i-name" className="label">Nom et prénom</label><input id="i-name" name="name" required className="input" autoComplete="name" /></div>
      <div><label htmlFor="i-email" className="label">Email</label><input id="i-email" name="email" type="email" required className="input" autoComplete="email" /></div>
      <div><label htmlFor="i-phone" className="label">Téléphone (facultatif)</label><input id="i-phone" name="phone" type="tel" className="input" autoComplete="tel" /></div>
      <div><label htmlFor="i-msg" className="label">Message (facultatif)</label><textarea id="i-msg" name="message" rows={3} className="input" /></div>
      <button className="btn-primary" disabled={state === "sending"}>{state === "sending" ? "Envoi…" : "Demander les dates"}</button>
    </form>
  );
}
