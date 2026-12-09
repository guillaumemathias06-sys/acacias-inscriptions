// Instants stockés en UTC, affichés en Europe/Paris. Dates civiles = chaînes "YYYY-MM-DD".
export const TZ = "Europe/Paris";

export function todayParis(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function formatDate(d: string | null | undefined) {
  if (!d) return "À renseigner";
  const [y, m, dd] = d.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, dd)));
}
export function formatDateShort(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, dd)));
}
export function formatInstant(d: Date | null | undefined) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: TZ }).format(d);
}
/** Âge révolu à une date de référence, sur dates civiles (aucune conversion horaire). */
export function ageAt(birthDate: string, refDate: string) {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [ry, rm, rd] = refDate.split("-").map(Number);
  let age = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) age--;
  return age;
}
export function birthYear(birthDate: string) {
  return Number(birthDate.slice(0, 4));
}
/** Convertit une date civile + heure locale de Paris en instant UTC. */
export function parisToUtc(dateStr: string, time: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = tzOffsetMinutes(new Date(guess));
  let utc = guess - offset * 60_000;
  const offset2 = tzOffsetMinutes(new Date(utc));
  if (offset2 !== offset) utc = guess - offset2 * 60_000;
  return new Date(utc);
}
function tzOffsetMinutes(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(date);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  return Math.round((asUtc - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}
export function addDays(dateStr: string, n: number) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
/** 1 = lundi … 7 = dimanche */
export function isoWeekday(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}
