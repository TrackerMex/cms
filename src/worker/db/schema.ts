import { sql } from "drizzle-orm";
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
  ATTACHMENT_KINDS, DEVICE_BRANDS, FUELS, LOCATOR_TYPES, ROLES, SERVICE_TYPES, STATUSES,
} from "../../shared/domain";

const keys = <T extends Record<string, unknown>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const inList = (column: string, values: readonly string[]) => sql.raw(`${column} IN (${values.map((v) => `'${v}'`).join(",")})`);

// Fechas-hora como milisegundos Unix (UTC). Fechas de cita como texto YYYY-MM-DD / HH:MM.
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch('subsec') * 1000)`);

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull(),
  displayName: text("display_name").notNull(),
  organization: text("organization").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  passwordHash: text("password_hash").notNull(),
  canDeleteServices: integer("can_delete_services", { mode: "boolean" }).notNull().default(false),
  canReopenCompleted: integer("can_reopen_completed", { mode: "boolean" }).notNull().default(false),
  canSyncSheet: integer("can_sync_sheet", { mode: "boolean" }).notNull().default(false),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("users_username_idx").on(t.username),
  check("users_role_check", inList("role", ROLES)),
]);

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(), // SHA-256 del token; el token en claro solo vive en la cookie
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)]);

export const agencies = sqliteTable("agencies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  commercialName: text("commercial_name").notNull(),
  agencyName: text("agency_name").notNull(),
  address: text("address").notNull(),
  municipality: text("municipality").notNull(),
  state: text("state").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
}, (t) => [uniqueIndex("agencies_commercial_name_idx").on(t.commercialName)]);

export const services = sqliteTable("services", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  folio: text("folio").notNull(),
  serviceType: text("service_type", { enum: keys(SERVICE_TYPES) }).notNull(),
  locatorType: text("locator_type", { enum: keys(LOCATOR_TYPES) }).notNull(),
  status: text("status", { enum: keys(STATUSES) }).notNull().default("pendiente"),
  version: integer("version").notNull().default(0), // bloqueo optimista
  cycle: integer("cycle").notNull().default(1), // aumenta cada vez que se reabre un folio

  // Agencia: referencia al catálogo + copia de los datos al momento de la solicitud
  agencyId: integer("agency_id").references(() => agencies.id, { onDelete: "set null" }),
  commercialName: text("commercial_name").notNull().default(""),
  agencyName: text("agency_name").notNull(),
  agencyAddress: text("agency_address").notNull(),
  municipality: text("municipality").notNull(),
  state: text("state").notNull(),

  clientName: text("client_name").notNull().default(""),
  creditNumber: text("credit_number").notNull().default(""),
  dealerName: text("dealer_name").notNull(),
  dealerPhone: text("dealer_phone").notNull(),
  dealerEmail: text("dealer_email").notNull().default(""),
  panicButton: integer("panic_button", { mode: "boolean" }),
  gasConversion: integer("gas_conversion", { mode: "boolean" }),
  deviceBrand: text("device_brand", { enum: keys(DEVICE_BRANDS) }),
  notes: text("notes").notNull().default(""), // texto plano (búsqueda); el formato vive en notesDoc
  notesDoc: text("notes_doc"), // NoteDocument JSON

  // Coordinación (ATC Tracker)
  trackerFolio: text("tracker_folio"),
  appointmentDate: text("appointment_date"),
  appointmentTime: text("appointment_time"),
  technician: text("technician"),
  coordinationComments: text("coordination_comments"),
  coordinationDoc: text("coordination_doc"), // NoteDocument JSON
  coordinatedAt: integer("coordinated_at", { mode: "timestamp_ms" }),

  // Resultado
  resultComments: text("result_comments"),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),

  pendingSince: integer("pending_since", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch('subsec') * 1000)`),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch('subsec') * 1000)`),
}, (t) => [
  index("services_status_idx").on(t.status),
  index("services_folio_idx").on(t.folio),
  index("services_appointment_idx").on(t.appointmentDate),
  index("services_created_idx").on(t.createdAt),
  check("services_status_check", inList("status", keys(STATUSES))),
]);

export const serviceUnits = sqliteTable("service_units", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  serviceId: integer("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  brand: text("brand").notNull(),
  model: text("model").notNull(),
  version: text("version").notNull().default(""),
  year: integer("year").notNull(),
  color: text("color").notNull(),
  vin: text("vin").notNull(),
  plates: text("plates").notNull().default(""),
  fuel: text("fuel", { enum: keys(FUELS) }).notNull(),
  termMonths: integer("term_months").notNull(),
  invoiceValue: real("invoice_value").notNull(),
}, (t) => [
  uniqueIndex("service_units_vin_idx").on(t.serviceId, t.vin),
  index("service_units_vin_search_idx").on(t.vin),
]);

export const EVENT_TYPES = [
  "created", "updated", "coordinated", "coordination_updated", "rescheduled", "in_progress", "cancelled",
  "result", "result_corrected", "paused", "resumed", "reopened", "attachment_added", "attachment_removed",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Bitácora inmutable: reemplaza los JSON status_history y coordination_history. */
export const serviceEvents = sqliteTable("service_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  serviceId: integer("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  cycle: integer("cycle").notNull(),
  type: text("type", { enum: EVENT_TYPES }).notNull(),
  actorId: integer("actor_id").references(() => users.id, { onDelete: "set null" }),
  reason: text("reason"),
  data: text("data", { mode: "json" }).$type<Record<string, unknown>>(),
  createdAt: createdAt(),
}, (t) => [index("service_events_service_idx").on(t.serviceId, t.id)]);

export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(), // UUID
  serviceId: integer("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  cycle: integer("cycle").notNull(),
  kind: text("kind", { enum: keys(ATTACHMENT_KINDS) }).notNull(),
  r2Key: text("r2_key").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  originalSize: integer("original_size").notNull(), // peso antes de comprimir en el navegador
  thumbKey: text("thumb_key"), // miniatura WebP generada en el navegador (fotos y videos)
  status: text("status", { enum: ["pending", "ready"] }).notNull().default("pending"),
  uploadedBy: integer("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  index("attachments_service_idx").on(t.serviceId, t.cycle),
  uniqueIndex("attachments_r2_key_idx").on(t.r2Key),
  index("attachments_status_idx").on(t.status, t.createdAt),
]);

export const notifications = sqliteTable("notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  serviceId: integer("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  message: text("message").notNull(),
  dedupeKey: text("dedupe_key"), // evita repetir avisos de demora
  readAt: integer("read_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [
  index("notifications_user_idx").on(t.userId, t.id),
  uniqueIndex("notifications_dedupe_idx").on(t.userId, t.dedupeKey),
]);

export type ServiceRow = typeof services.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
