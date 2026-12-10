import nodemailer from "nodemailer";
import { eq } from "drizzle-orm";
import { db, schema, type DbOrTx } from "@/db";
import { config } from "./env";
import { enqueueJob } from "./jobs";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, paragraphs: string[], cta?: { label: string; url: string }) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.55">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const button = cta
    ? `<p style="margin:24px 0"><a href="${esc(cta.url)}" style="background:#2A5BE6;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600;display:inline-block">${esc(cta.label)}</a></p><p style="font-size:12px;color:#4A5B7F">Si le bouton ne fonctionne pas : ${esc(cta.url)}</p>`
    : "";
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#F4F8FF;font-family:Arial,sans-serif;color:#0B1B3F">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="text-align:center;padding:8px 0 16px"><img src="${config.appUrl}/logo-acacias.png" alt="Les Acacias — Tennis Club" width="96" height="96" style="width:96px;height:96px"></div>
<div style="background:#fff;border-radius:16px;padding:28px">
<h1 style="font-size:20px;margin:0 0 16px;color:#0B1B3F">${esc(title)}</h1>${body}${button}</div>
<p style="font-size:12px;color:#4A5B7F;text-align:center;margin-top:16px">Tennis Club Les Acacias — message automatique lié à votre inscription.</p>
</div></body></html>`;
  const text = [title, "", ...paragraphs, cta ? `\n${cta.label} : ${cta.url}` : ""].join("\n");
  return { html, text };
}

export type EmailTemplate =
  | "login_link" | "request_received" | "placement_proposed" | "registration_confirmed" | "schedule"
  | "receipt" | "installment_reminder" | "payment_failed" | "spot_available" | "cancellation"
  | "interest_ack" | "staff_alert" | "offline_reserved" | "welcome" | "password_reset" | "reenrollment";

export function renderEmail(template: EmailTemplate, d: Record<string, string>) {
  switch (template) {
    case "reenrollment":
      return { subject: d.subject, ...layout(d.subject, [d.message, "Connectez-vous avec votre email et votre mot de passe : vos coordonnées et vos enfants sont déjà enregistrés.", "Vous ne souhaitez plus recevoir ces messages ? Répondez simplement à cet email."], { label: "Je me réinscris", url: d.url }) };
    case "welcome":
      return { subject: "Votre compte Les Acacias est créé", ...layout("Bienvenue aux Acacias", ["Votre compte est créé avec cette adresse email et le mot de passe choisi lors de l'inscription.", "Il vous permet de suivre vos inscriptions et d'inscrire d'autres membres de la famille sans ressaisir vos coordonnées."], { label: "Accéder à mon espace", url: d.url }) };
    case "password_reset":
      return { subject: "Choisir un nouveau mot de passe — Les Acacias", ...layout("Nouveau mot de passe", ["Vous avez demandé à définir un nouveau mot de passe. Ce lien est valable 1 heure et ne sert qu'une fois.", "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe actuel reste valable."], { label: "Choisir mon mot de passe", url: d.url }) };
    case "login_link":
      return { subject: "Votre lien de connexion — Les Acacias", ...layout("Connexion à votre espace", ["Voici votre lien de connexion. Il est valable 30 minutes et ne peut servir qu'une fois.", "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message."], { label: "Me connecter", url: d.url }) };
    case "request_received":
      return { subject: `Demande reçue — ${d.offer}`, ...layout("Nous avons bien reçu votre demande", [`Participant : ${d.participant}\nOffre : ${d.offer}\nRéférence : ${d.reference}`, "La direction sportive vous proposera un groupe. Vous recevrez alors un lien pour valider et régler l'inscription. Aucun paiement n'est demandé à ce stade."], { label: "Suivre ma demande", url: d.url }) };
    case "placement_proposed":
      return { subject: `Groupe proposé — ${d.offer}`, ...layout("Un groupe vous est proposé", [`Participant : ${d.participant}\nOffre : ${d.offer}\nGroupe : ${d.group}`, `Ce lien est valable jusqu'au ${d.expires}. Passé ce délai, la place pourra être proposée à une autre famille.`], { label: "Valider et régler", url: d.url }) };
    case "registration_confirmed":
      return { subject: `Inscription confirmée — ${d.participant}`, ...layout("Inscription confirmée", [`Participant : ${d.participant}\nOffre : ${d.offer}\nRéférence : ${d.reference}`, d.extra ?? ""].filter(Boolean), { label: "Voir mon dossier", url: d.url }) };
    case "schedule":
      return { subject: `Votre échéancier — ${d.reference}`, ...layout("Votre échéancier de paiement", [`Total : ${d.total}`, d.lines, "Les échéances suivantes seront prélevées automatiquement sur le moyen de paiement enregistré, aux dates indiquées."], { label: "Voir mon dossier", url: d.url }) };
    case "receipt":
      return { subject: `Reçu ${d.receipt}`, ...layout("Reçu de paiement", [`Reçu n° ${d.receipt}\nMontant : ${d.amount}\nDate : ${d.date}\nInscription : ${d.reference}`], { label: "Télécharger le reçu", url: d.url }) };
    case "installment_reminder":
      return { subject: `Prochaine échéance le ${d.date}`, ...layout("Rappel d'échéance", [`Une échéance de ${d.amount} sera prélevée le ${d.date} pour l'inscription ${d.reference}.`], { label: "Voir mon échéancier", url: d.url }) };
    case "payment_failed":
      return { subject: `Paiement non abouti — ${d.reference}`, ...layout("Un paiement n'a pas abouti", [`Le paiement de ${d.amount} pour l'inscription ${d.reference} n'a pas pu être effectué.`, "Merci de régulariser via le lien ci-dessous. La place n'est pas annulée automatiquement ; contactez le club en cas de difficulté."], { label: "Régulariser", url: d.url }) };
    case "spot_available":
      return { subject: `Une place s'est libérée — ${d.offer}`, ...layout("Une place est disponible", [`Participant : ${d.participant}\nOffre : ${d.offer}`, `La place vous est réservée jusqu'au ${d.expires}. Sans validation à cette date, elle sera proposée à la famille suivante.`], { label: "Valider et régler", url: d.url }) };
    case "cancellation":
      return { subject: `Inscription annulée — ${d.reference}`, ...layout("Annulation enregistrée", [`L'inscription ${d.reference} (${d.participant}) est annulée.`, d.extra ?? "Un éventuel remboursement est traité selon les conditions de l'offre."]) };
    case "interest_ack":
      return { subject: `Demande d'information — ${d.offer}`, ...layout("Merci pour votre intérêt", [`Nous vous informerons dès que les dates et tarifs de « ${d.offer} » seront disponibles. Aucune réservation n'est enregistrée.`]) };
    case "offline_reserved":
      return { subject: `Place réservée — ${d.offer}`, ...layout("Votre place est réservée", [`Participant : ${d.participant}\nOffre : ${d.offer}\nRéférence : ${d.reference}\nMontant : ${d.total}`, d.instructions, `La place est réservée jusqu'au ${d.expires}. Sans règlement à cette date, elle pourra être libérée.`], { label: "Voir mon dossier", url: d.url }) };
    case "staff_alert":
      return { subject: `[Les Acacias] ${d.title}`, ...layout(d.title, [d.body], d.url ? { label: "Ouvrir", url: d.url } : undefined) };
  }
}

/** Ajoute un email à l'historique et planifie son envoi. Idempotent via dedupeKey. */
export async function queueEmail(tx: DbOrTx, opts: { to: string; template: EmailTemplate; data: Record<string, string>; dedupeKey: string; registrationId?: string | null }) {
  const r = renderEmail(opts.template, opts.data);
  const [row] = await tx.insert(schema.emailMessages)
    .values({ dedupeKey: opts.dedupeKey, to: opts.to, template: opts.template, subject: r.subject, html: r.html, text: r.text, registrationId: opts.registrationId ?? null })
    .onConflictDoNothing()
    .returning();
  if (row) await enqueueJob(tx, "email.send", { emailId: row.id }, { dedupeKey: `email:${row.id}` });
  return row ?? null;
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
export async function deliverEmail(emailId: string) {
  const [m] = await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.id, emailId));
  if (!m || m.status === "sent" || m.status === "suppressed_test") return;
  if (config.emailProvider !== "smtp") {
    // Mode test : aucun message réel ; consultable dans l'administration (Emails).
    await db.update(schema.emailMessages).set({ status: "suppressed_test", attempts: m.attempts + 1 }).where(eq(schema.emailMessages.id, m.id));
    if (!config.isProd) console.info(`[email:outbox] ${m.to} — ${m.subject}\n${m.text}`);
    return;
  }
  transport ??= nodemailer.createTransport(config.smtpUrl);
  try {
    const info = await transport.sendMail({ from: config.emailFrom, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: { "X-Entity-Ref-ID": m.dedupeKey } });
    await db.update(schema.emailMessages).set({ status: "sent", sentAt: new Date(), providerId: info.messageId, attempts: m.attempts + 1 }).where(eq(schema.emailMessages.id, m.id));
  } catch (e) {
    await db.update(schema.emailMessages).set({ status: "failed", lastError: String(e).slice(0, 500), attempts: m.attempts + 1 }).where(eq(schema.emailMessages.id, m.id));
    throw e; // la tâche sera retentée
  }
}
