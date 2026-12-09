import { z } from "zod";
import {
  ALLOWED_MIME, ATTACHMENT_KINDS, DEVICE_BRANDS, FUELS, LOCATOR_TYPES, MAX_UNITS_PER_SERVICE, SERVICE_TYPES,
} from "./domain";

const keys = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const text = (label: string, max = 200) =>
  z.string({ error: `Falta ${label}.` }).trim().min(1, `Falta ${label}.`).max(max, `${label} es demasiado largo.`);
const optionalText = (max = 200) => z.string().trim().max(max).optional().default("");

/** Árbol del comentario con formato; la validación fina (etiquetas, colores, imágenes) está en note.ts. */
const noteDoc = z.array(z.unknown()).max(3000).default([]);

export const unitSchema = z.object({
  brand: text("la marca", 60),
  model: text("el modelo", 80),
  version: optionalText(80),
  year: z.coerce.number().int().min(1980, "Año inválido.").max(2100, "Año inválido."),
  color: text("el color", 40),
  vin: z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/, "El VIN debe tener 17 caracteres válidos."),
  plates: optionalText(15).transform((v) => v.toUpperCase()),
  fuel: z.enum(keys(FUELS), { error: "Selecciona el combustible." }),
  termMonths: z.coerce.number().int().positive("El plazo debe ser mayor que cero.").max(120),
  invoiceValue: z.coerce.number().nonnegative("Valor de factura inválido.").max(100_000_000),
});
export type UnitInput = z.infer<typeof unitSchema>;

export const serviceSchema = z.object({
  folio: text("el folio", 40),
  serviceType: z.enum(keys(SERVICE_TYPES), { error: "Selecciona el tipo de servicio." }),
  locatorType: z.enum(keys(LOCATOR_TYPES), { error: "Selecciona el tipo de localizador." }),
  // Agencia del catálogo, o null para capturarla a mano ("OTRO").
  agencyId: z.number().int().positive().nullable(),
  agencyName: optionalText(120),
  agencyAddress: optionalText(300),
  municipality: optionalText(120),
  state: optionalText(80),
  clientName: optionalText(160),
  creditNumber: optionalText(60),
  dealerName: text("el nombre del asesor", 120),
  dealerPhone: z.string().transform((v) => v.replace(/\D/g, "")).pipe(z.string().length(10, "El teléfono debe tener 10 dígitos.")),
  dealerEmail: z.union([z.literal(""), z.email("Correo inválido.")]).optional().default("").transform((v) => v.toLowerCase()),
  panicButton: z.boolean().nullable().default(null),
  gasConversion: z.boolean().nullable().default(null),
  deviceBrand: z.enum(keys(DEVICE_BRANDS)).nullable().default(null),
  notesDoc: noteDoc,
  units: z.array(unitSchema).min(1, "Agrega al menos una unidad.").max(MAX_UNITS_PER_SERVICE, `Máximo ${MAX_UNITS_PER_SERVICE} unidades por folio.`)
    .refine((units) => new Set(units.map((u) => u.vin)).size === units.length, "Hay un VIN repetido dentro del folio."),
}).refine(
  (s) => s.agencyId !== null || (s.agencyName && s.agencyAddress && s.municipality && s.state),
  "Completa Agencia, Dirección, Municipio y Estado, o elige una agencia del catálogo.",
);
export type ServiceInput = z.infer<typeof serviceSchema>;

const version = z.number({ error: "Vuelve a abrir el servicio antes de guardar." }).int().nonnegative();

export const coordinateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("en_proceso"), version, trackerFolio: text("el folio de Tracker", 60), commentsDoc: noteDoc }),
  z.object({ action: z.literal("cancelado"), version, trackerFolio: text("el folio de Tracker", 60), commentsDoc: noteDoc }),
  z.object({
    action: z.enum(["coordinar", "reagendar"]),
    version,
    trackerFolio: text("el folio de Tracker", 60),
    appointmentDate: z.iso.date("Fecha de cita inválida."),
    appointmentTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora de cita inválida."),
    technician: text("el técnico", 120),
    commentsDoc: noteDoc,
  }),
]);
export type CoordinateInput = z.infer<typeof coordinateSchema>;

export const resultSchema = z.object({
  version,
  result: z.enum(["realizado", "no_realizado"], { error: "Selecciona un resultado válido." }),
  comments: optionalText(5000),
}).refine((r) => r.result === "realizado" || r.comments.length > 0, "Indica el motivo por el que no se realizó el servicio.");

export const lifecycleSchema = z.object({
  version,
  action: z.enum(["pause", "resume", "reopen"]),
  reason: text("el motivo", 1000),
});

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, "Escribe tu usuario.").max(80),
  password: z.string().min(1, "Escribe tu contraseña.").max(200),
  organization: z.enum(["custom_lab", "tracker"]).optional(),
});

export const uploadRequestSchema = z.object({
  kind: z.enum(keys(ATTACHMENT_KINDS)),
  fileName: z.string().trim().min(1).max(200).transform((v) => v.replace(/[\u0000-\u001f"\\/]/g, "_")),
  mimeType: z.enum(Object.keys(ALLOWED_MIME) as [string, ...string[]], { error: "Tipo de archivo no permitido." }),
  size: z.number().int().positive(),
  originalSize: z.number().int().positive(),
});

export const sheetSyncSchema = z.object({
  row: z.number().int().min(3, "Indica una fila válida (desde la 3).").max(1_000_000),
  unitIndex: z.number().int().min(0),
});

export function firstError(error: z.ZodError) {
  return error.issues[0]?.message ?? "Datos inválidos.";
}
