// Tiempo de atención de solicitudes pendientes, contado solo en horario laboral
// (lunes a sábado, 08:00–18:00, hora de Ciudad de México). Portado del CRM anterior.
import { TIME_ZONE } from "./domain";

export const ATTENTION_THRESHOLDS = [31, 61, 120] as const;

const localParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const offsetFormat = new Intl.DateTimeFormat("en", { timeZone: TIME_ZONE, timeZoneName: "longOffset" });

/** Momento en que empieza a contar el plazo: si llegó fuera de horario, a las 08:00 del siguiente día hábil. */
export function attentionStart(timestamp: number) {
  const local = Object.fromEntries(localParts.formatToParts(timestamp).map((p) => [p.type, Number(p.value)]));
  const day = new Date(Date.UTC(local.year!, local.month! - 1, local.day!, 8));
  if (day.getUTCDay() !== 0 && local.hour! >= 8 && local.hour! < 18) return timestamp;
  if (local.hour! >= 18 || day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  const offset = offsetFormat.formatToParts(day).find((p) => p.type === "timeZoneName")?.value;
  const match = offset?.match(/GMT([+-])(\d{2}):(\d{2})/);
  const minutes = match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return day.getTime() - minutes * 60_000;
}

export function attentionLevel(startsAt: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - startsAt) / 60_000));
  const threshold = [...ATTENTION_THRESHOLDS].reverse().find((t) => minutes >= t) ?? null;
  const tone: "green" | "yellow" | "red" = minutes >= 61 ? "red" : minutes >= 31 ? "yellow" : "green";
  return { minutes, threshold, tone };
}

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
