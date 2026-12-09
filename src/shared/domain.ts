// Catálogos, estatus y reglas de negocio compartidas por el Worker y el navegador.
// Todo lo que decide "quién puede hacer qué" vive aquí para que la API y la UI
// nunca se contradigan.

export const ROLES = ["custom_lab", "tracker", "results", "viewer"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  custom_lab: "Custom Lab",
  tracker: "ATC Tracker",
  results: "Resultados",
  viewer: "Consulta",
};

export const SERVICE_TYPES = { instalacion: "Instalación", revision: "Revisión", desinstalacion: "Desinstalación" } as const;
export type ServiceType = keyof typeof SERVICE_TYPES;

export const LOCATOR_TYPES = {
  normal: "Normal (con bloqueo)",
  autonomo: "Autónomo (solo reporte)",
  combo: "Combo (uno con bloqueo y otro solo reporte)",
} as const;
export type LocatorType = keyof typeof LOCATOR_TYPES;

export const FUELS = { gasolina: "Gasolina", diesel: "Diésel", hibrido: "Híbrido", electrico: "Eléctrico" } as const;
export type Fuel = keyof typeof FUELS;

export const DEVICE_BRANDS = { advantage: "Advantage", voltswitch: "Voltswitch" } as const;
export type DeviceBrand = keyof typeof DEVICE_BRANDS;

export const STANDARD_TERMS = [12, 24, 36, 48, 60] as const;
export const MAX_UNITS_PER_SERVICE = 15;

// Un solo campo de estatus reemplaza status + coordinationStatus + serviceStatus del sistema anterior.
export const STATUSES = {
  pendiente: "Pendiente de coordinar",
  en_proceso: "En proceso",
  coordinado: "Coordinado",
  reagendado: "Reagendado",
  cancelado: "Cancelado",
  pausado: "Pausado",
  realizado: "Realizado",
  no_realizado: "No realizado",
} as const;
export type Status = keyof typeof STATUSES;

export const FINISHED_STATUSES: readonly Status[] = ["realizado", "no_realizado"];
export const SCHEDULED_STATUSES: readonly Status[] = ["coordinado", "reagendado"];

export const isFinished = (status: Status) => FINISHED_STATUSES.includes(status);
export const isScheduled = (status: Status) => SCHEDULED_STATUSES.includes(status);

export type Actor = { role: Role; canDeleteServices: boolean; canReopenCompleted: boolean; canSyncSheet: boolean };

export const can = {
  createService: (a: Actor) => a.role === "custom_lab",
  editService: (a: Actor, s: Status) => a.role === "custom_lab" && !isFinished(s),
  coordinate: (a: Actor, s: Status) => a.role === "tracker" && s !== "pausado" && !isFinished(s),
  reschedule: (a: Actor, s: Status) => a.role === "tracker" && isScheduled(s),
  recordResult: (a: Actor, s: Status) => a.role === "results" && (isScheduled(s) || isFinished(s)),
  pause: (a: Actor, s: Status) => (a.role === "custom_lab" || a.role === "tracker") && s !== "pausado" && !isFinished(s),
  resume: (a: Actor, s: Status) => (a.role === "custom_lab" || a.role === "tracker") && s === "pausado",
  reopen: (a: Actor, s: Status) =>
    a.role === "results" && (s === "no_realizado" || (s === "realizado" && a.canReopenCompleted)),
  deleteService: (a: Actor) => a.canDeleteServices,
  syncSheet: (a: Actor) => a.canSyncSheet,
  /** Como en el CRM anterior: Custom Lab y Consulta ven la orden de servicio solo cuando el caso ya terminó. */
  viewAttachment: (a: Actor, kind: AttachmentKind, s: Status) =>
    kind !== "order" || isFinished(s) || a.role === "tracker" || a.role === "results",
  uploadAttachment: (a: Actor, kind: AttachmentKind, s: Status) => {
    if (a.role === "viewer") return false;
    if (kind === "note_image") return (a.role === "custom_lab" || a.role === "tracker") && !isFinished(s);
    if (kind === "request") return a.role === "custom_lab" && !isFinished(s);
    if (kind === "order") return a.role === "results";
    return a.role === "results" || a.role === "tracker"; // evidence
  },
};

// ---------- Archivos ----------
export const ATTACHMENT_KINDS = {
  request: "Documentos de la solicitud",
  order: "Orden de servicio",
  evidence: "Evidencia (fotos y videos)",
  note_image: "Imagen de comentario", // no se lista aparte: se muestra dentro del comentario
} as const;
export const LISTED_KINDS = ["request", "order", "evidence"] as const satisfies readonly AttachmentKind[];
export type AttachmentKind = keyof typeof ATTACHMENT_KINDS;

export type FileCategory = "image" | "video" | "pdf";
export const ALLOWED_MIME: Record<string, FileCategory> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "image/heic": "image",
  "image/heif": "image",
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "application/pdf": "pdf",
};
export const MAX_BYTES: Record<FileCategory, number> = {
  image: 20 * 1024 * 1024,
  pdf: 30 * 1024 * 1024,
  video: 1024 * 1024 * 1024,
};
export const KIND_CATEGORIES: Record<AttachmentKind, readonly FileCategory[]> = {
  request: ["image", "pdf"],
  order: ["pdf"],
  evidence: ["image", "video", "pdf"],
  note_image: ["image"],
};
export const MAX_ATTACHMENTS_PER_SERVICE = 60;

export function categoryOf(mime: string): FileCategory | null {
  return ALLOWED_MIME[mime] ?? null;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

// ---------- Fechas ----------
export const TIME_ZONE = "America/Mexico_City";

export function mexicoDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function formatDateTime(value: number | string | Date) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(value));
}

export function formatDate(isoDate: string) {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}
