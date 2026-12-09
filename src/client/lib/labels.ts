// Etiquetas y colores de estatus idénticos al CRM original (calendar-data.ts / status-timestamp.ts).
import type { Role, Status } from "@shared/domain";

export type StateColor = "blue" | "green" | "red" | "gray" | "purple" | "orange" | "yellow";

export const STATE: Record<Status, { color: StateColor; label: string }> = {
  pausado: { color: "blue", label: "Pausado" },
  realizado: { color: "green", label: "Terminado · Realizado" },
  no_realizado: { color: "red", label: "Terminado · No realizado" },
  cancelado: { color: "gray", label: "Cancelado" },
  en_proceso: { color: "purple", label: "En proceso" },
  reagendado: { color: "orange", label: "Reagendado" },
  coordinado: { color: "yellow", label: "Coordinado" },
  pendiente: { color: "gray", label: "Pendiente · Solicitado" },
};

/** Estatus de coordinación como lo mostraba el CRM original. */
export const COORDINATION_LABEL: Partial<Record<Status, string>> = {
  en_proceso: "En proceso", coordinado: "Coordinado", reagendado: "Reagendado", cancelado: "Cancelado",
};

/** Resultados del informe "Servicios" (service-analytics.ts). */
export const OUTCOME_LABEL: Record<Status, string> = {
  reagendado: "Reagendado", en_proceso: "En proceso", realizado: "Realizado", no_realizado: "No realizado",
  coordinado: "Coordinado", cancelado: "Cancelado", pendiente: "Pendiente", pausado: "Pausado",
};
export const OUTCOME_ORDER: Status[] = ["reagendado", "en_proceso", "realizado", "no_realizado", "coordinado", "cancelado", "pendiente", "pausado"];

export const ROLE_SUBTITLE: Record<Role, string> = {
  custom_lab: "Solicitante · Custom Lab", tracker: "ATC Tracker", viewer: "Consulta · Solo lectura", results: "Resultados · Tracker",
};

const MX = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function mxStamp(value: string | number | Date) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const p = Object.fromEntries(MX.formatToParts(date).map((x) => [x.type, x.value]));
  return { text: `${p.day}/${p.month}/${p.year} · ${p.hour}:${p.minute}`, dateTime: date.toISOString() };
}
export const dmy = (date: string | null | undefined) => (date ? date.split("-").reverse().join("/") : "");

type Stampable = { status: Status; closedAt: string | null; createdAt: string; appointmentDate: string | null; appointmentTime: string | null };
export function statusTimestamp(s: Stampable) {
  if (s.status === "realizado" || s.status === "no_realizado") {
    const d = s.closedAt ? mxStamp(s.closedAt) : null;
    return { label: "Cierre", text: d?.text ?? "Fecha no registrada", dateTime: d?.dateTime };
  }
  if ((s.status === "coordinado" || s.status === "reagendado") && s.appointmentDate) {
    const time = s.appointmentTime?.slice(0, 5);
    return { label: "Cita", text: `${dmy(s.appointmentDate)}${time ? ` · ${time}` : " · Hora por confirmar"}`, dateTime: time ? `${s.appointmentDate}T${time}:00-06:00` : s.appointmentDate };
  }
  const d = mxStamp(s.createdAt);
  return d ? { label: "Registro", ...d } : null;
}
