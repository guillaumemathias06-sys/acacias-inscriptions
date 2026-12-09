import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { Flash } from "@/components/Flash";
import { requireStaff } from "@/lib/auth";
import { ageAt, formatDate, todayParis } from "@/lib/dates";
import { WEEKDAYS } from "@/lib/offer-view";
import { attendanceAction, cancelSession } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Groupe" };

export default async function GroupPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff(["ADMIN", "REGISTRAR", "COACH"]);
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [row] = await db.select({ g: schema.groups, o: schema.offers }).from(schema.groups).innerJoin(schema.offers, eq(schema.offers.id, schema.groups.offerId)).where(eq(schema.groups.id, id));
  if (!row) notFound();
  if (ctx.user.staffRole === "COACH" && row.g.coachId !== ctx.user.id) redirect("/admin/groupes?erreur=Groupe+non+attribué");
  const sessions = await db.select().from(schema.activitySessions).where(eq(schema.activitySessions.groupId, id)).orderBy(asc(schema.activitySessions.date));
  const today = todayParis();
  const current = sessions.find((s) => s.id === sp.seance) ?? sessions.find((s) => s.date >= today && !s.cancelled) ?? sessions.at(-1);
  // Participants présents sur la séance choisie (places confirmées) : couvre écoles, semaines et journées
  const roster = current ? await db.select({ p: schema.participants, r: schema.registrations }).from(schema.seatReservations)
    .innerJoin(schema.participants, eq(schema.participants.id, schema.seatReservations.participantId))
    .innerJoin(schema.registrations, eq(schema.registrations.id, schema.seatReservations.registrationId))
    .where(and(eq(schema.seatReservations.sessionId, current.id), eq(schema.seatReservations.status, "CONFIRMED")))
    .orderBy(asc(schema.participants.lastName), asc(schema.participants.firstName)) : [];
  const att = current ? await db.select().from(schema.attendance).where(eq(schema.attendance.sessionId, current.id)) : [];
  const guardians = roster.length ? await db.select().from(schema.guardianships).where(and(inArray(schema.guardianships.participantId, roster.map((r) => r.p.id)), eq(schema.guardianships.isPrimary, true))) : [];
  const coachView = ctx.user.staffRole === "COACH";

  return (
    <div className="space-y-6">
      <Link href="/admin/groupes" className="hint underline">← Groupes</Link>
      <h1 className="font-heading text-3xl font-bold">{row.g.name}</h1>
      <p className="text-club-muted">{row.o.title} · {[row.g.periodLabel, row.g.weekday ? WEEKDAYS[row.g.weekday] : null, row.g.startTime && `${row.g.startTime}–${row.g.endTime}`, row.g.location].filter(Boolean).join(" · ")} · capacité {row.g.capacityMax ?? "à renseigner"}</p>
      <Flash sp={sp} />
      <div className="flex flex-wrap gap-2"><a href={`/api/admin/export/group?id=${id}`} className="btn-secondary btn-sm">Liste du groupe (CSV)</a>{!coachView && <Link href={`/admin/offres/${row.o.id}#groupes`} className="btn-secondary btn-sm">Modifier le groupe</Link>}</div>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <nav aria-label="Séances" className="card !p-3 max-h-[560px] overflow-y-auto">
          <ul className="space-y-1">{sessions.map((s) => (
            <li key={s.id}><Link href={`/admin/groupes/${id}?seance=${s.id}`} aria-current={s.id === current?.id ? "page" : undefined}
              className={`block rounded-lg px-3 py-2 text-sm ${s.id === current?.id ? "bg-club-blue text-white" : "hover:bg-club-ice"}`}>
              {formatDate(s.date)}{s.cancelled ? " — annulée" : ""}</Link></li>
          ))}</ul>
          {sessions.length === 0 && <p className="hint">Aucune séance générée.</p>}
        </nav>
        {current ? (
          <form action={attendanceAction} className="card space-y-3">
            <input type="hidden" name="sessionId" value={current.id} />
            <h2 className="font-heading text-xl font-bold">Séance du {formatDate(current.date)} — {roster.length} inscrit(s)</h2>
            {current.cancelled && <p className="font-semibold">Séance annulée{current.note ? ` : ${current.note}` : ""}.</p>}
            <table className="table"><caption className="sr-only">Pointage des présences</caption>
              <thead><tr><th>Participant</th><th>Âge</th><th>Niveau</th><th>Urgence</th><th>Présence</th></tr></thead>
              <tbody>{roster.map(({ p, r }) => {
                const a = att.find((x) => x.participantId === p.id)?.status ?? "";
                const g = guardians.find((x) => x.participantId === p.id);
                return (
                  <tr key={p.id}>
                    <td className="font-semibold">{p.lastName} {p.firstName}</td><td>{ageAt(p.birthDate, today)} ans</td><td>{r.declaredLevel ?? "—"}</td>
                    <td className="text-xs">{p.emergencyContactName ? `${p.emergencyContactName} ${p.emergencyContactPhone ?? ""}` : g ? `${g.firstName} ${g.phone}` : p.phone ?? "—"}</td>
                    <td>
                      <fieldset className="flex flex-wrap gap-2"><legend className="sr-only">Présence de {p.firstName} {p.lastName}</legend>
                        {[["PRESENT", "Présent"], ["ABSENT", "Absent"], ["EXCUSED", "Absence signalée"]].map(([v, l]) => (
                          <label key={v} className="inline-flex items-center gap-1 text-sm"><input type="radio" name={`p:${p.id}`} value={v} defaultChecked={a === v} className="h-5 w-5" />{l}</label>
                        ))}
                      </fieldset>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
            {roster.length > 0 && <button className="btn-primary">Enregistrer les présences</button>}
          </form>
        ) : <p className="hint">Générez les séances depuis la fiche de l&apos;offre.</p>}
      </div>
      {current && !coachView && !current.cancelled && (
        <form action={cancelSession} className="card !p-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="sessionId" value={current.id} />
          <div><label htmlFor="note" className="label">Annuler cette séance (motif)</label><input id="note" name="note" className="input" /></div>
          <button className="btn-danger btn-sm">Annuler la séance</button>
        </form>
      )}
    </div>
  );
}
