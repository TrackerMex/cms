import { and, asc, count, countDistinct, desc, eq, exists, inArray, like, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import { z } from "zod";
import { can, FUELS, isFinished, isScheduled, mexicoDate, SERVICE_TYPES, STATUSES, type ServiceType, type Status } from "../../shared/domain";
import { InvalidNote, noteImages, noteText, validateNote } from "../../shared/note";
import { coordinateSchema, lifecycleSchema, resultSchema, serviceSchema, sheetSyncSchema, type ServiceInput, type UnitInput } from "../../shared/schemas";
import type { Db } from "../db/client";
import { agencies, attachments, serviceEvents, serviceUnits, services, users, type ServiceRow } from "../db/schema";
import { eventInsert, notifyInsert, NULL_ID } from "../lib/events";
import { actorOf, ensure, fail, parseBody, parseId, type AppEnv } from "../lib/http";
import { SheetError, sheetData, writeRow } from "../lib/sheets";
import { deletePrefix } from "../lib/storage";

export const servicesRoutes = new Hono<AppEnv>();

const atVersion = (id: number, version: number) => and(eq(services.id, id), eq(services.version, version));

function unitInsert(db: Db, serviceId: number, version: number, unit: UnitInput, position: number) {
  const v = <T>(value: T, name: string) => sql<T>`${value}`.as(name);
  return db.insert(serviceUnits).select(
    db.select({
      id: NULL_ID(), serviceId: services.id, position: v(position, "position"), brand: v(unit.brand, "brand"), model: v(unit.model, "model"),
      version: v(unit.version, "version"), year: v(unit.year, "year"), color: v(unit.color, "color"), vin: v(unit.vin, "vin"),
      plates: v(unit.plates, "plates"), fuel: v(unit.fuel, "fuel"), termMonths: v(unit.termMonths, "term_months"),
      invoiceValue: v(unit.invoiceValue, "invoice_value"),
    }).from(services).where(atVersion(serviceId, version)),
  );
}

async function resolveAgency(db: Db, input: ServiceInput) {
  if (input.agencyId === null) {
    return { agencyId: null, commercialName: input.agencyName, agencyName: input.agencyName, agencyAddress: input.agencyAddress, municipality: input.municipality, state: input.state };
  }
  const [agency] = await db.select().from(agencies).where(and(eq(agencies.id, input.agencyId), eq(agencies.active, true)));
  if (!agency) return fail(400, "Selecciona una agencia válida del catálogo.");
  return {
    agencyId: agency.id, commercialName: agency.commercialName, agencyName: agency.agencyName, agencyAddress: agency.address,
    municipality: agency.municipality, state: agency.state,
  };
}

/**
 * Valida un comentario con formato. Las imágenes deben ser archivos "note_image" ya subidos a ESTE servicio,
 * así nadie puede incrustar archivos de otro folio.
 */
async function noteFields(db: Db, serviceId: number | null, raw: unknown[]) {
  let doc;
  try { doc = validateNote(raw); } catch (error) {
    return fail(400, error instanceof InvalidNote ? error.message : "Comentario inválido.");
  }
  const images = noteImages(doc);
  if (images.length) {
    if (serviceId === null) return fail(400, "Guarda el servicio antes de agregar imágenes al comentario.");
    const found = await db.select({ id: attachments.id }).from(attachments).where(and(
      eq(attachments.serviceId, serviceId), eq(attachments.kind, "note_image"), eq(attachments.status, "ready"), inArray(attachments.id, images)));
    if (found.length !== new Set(images).size) return fail(400, "Una imagen del comentario no terminó de subirse. Vuelve a agregarla.");
  }
  const text = noteText(doc);
  return { text, json: text || images.length ? JSON.stringify(doc) : null };
}

async function requestFields(db: Db, serviceId: number | null, input: ServiceInput) {
  const note = await noteFields(db, serviceId, input.notesDoc);
  return {
    folio: input.folio, serviceType: input.serviceType, locatorType: input.locatorType, clientName: input.clientName,
    creditNumber: input.creditNumber, dealerName: input.dealerName, dealerPhone: input.dealerPhone, dealerEmail: input.dealerEmail,
    panicButton: input.panicButton, gasConversion: input.gasConversion, deviceBrand: input.deviceBrand,
    notes: note.text, notesDoc: note.json,
  };
}

async function loadService(db: Db, id: number) {
  const [service] = await db.select().from(services).where(eq(services.id, id));
  if (!service) return fail(404, "Servicio no encontrado.");
  return service;
}

/** Ejecuta UPDATE con bloqueo optimista + inserciones dependientes en una sola transacción. */
async function commit(db: Db, current: ServiceRow, values: Partial<typeof services.$inferInsert>, extra: (next: number) => Parameters<Db["batch"]>[0][number][]) {
  const next = current.version + 1;
  const update = db.update(services).set({ ...values, version: next, updatedAt: new Date() })
    .where(atVersion(current.id, current.version)).returning();
  const [rows] = await db.batch([update, ...extra(next)]);
  const updated = rows[0];
  if (!updated) return fail(409, "Otro usuario actualizó este servicio. Actualiza la página e inténtalo de nuevo.");
  return updated;
}

function checkVersion(current: ServiceRow, version: number) {
  if (current.version !== version) fail(409, "El servicio cambió. Actualiza la página antes de guardar.");
}

const label = (s: Pick<ServiceRow, "folio" | "serviceType">) => `Folio ${s.folio} · ${SERVICE_TYPES[s.serviceType]}`;

// ---------- Consultas ----------

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.string().optional().transform((v) => v?.split(",").filter((s): s is Status => s in STATUSES)),
  type: z.string().optional().transform((v) => v?.split(",").filter((t): t is ServiceType => t in SERVICE_TYPES)),
  from: z.iso.date().optional(), // fecha de solicitud (CDMX)
  to: z.iso.date().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  closedMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), // "Servicios cerrados este mes"
});
type ListFilters = z.infer<typeof listQuery>;

/** Día de solicitud en CDMX (UTC-6) a partir de created_at. */
const requestDay = sql<string>`strftime('%Y-%m-%d', ${services.createdAt} / 1000, 'unixepoch', '-6 hours')`;

function listFilters(db: Db, { q, status, type, from, to, closedMonth }: ListFilters) {
  const filters: (SQL | undefined)[] = [];
  if (closedMonth) filters.push(sql`strftime('%Y-%m', ${services.closedAt} / 1000, 'unixepoch', '-6 hours') = ${closedMonth}`);
  // Un filtro presente pero sin valores válidos no devuelve nada (en vez de ignorarse).
  if (status) filters.push(status.length ? inArray(services.status, status) : sql`0`);
  if (type) filters.push(type.length ? inArray(services.serviceType, type) : sql`0`);
  if (from) filters.push(sql`${requestDay} >= ${from}`);
  if (to) filters.push(sql`${requestDay} <= ${to}`);
  if (q) {
    const term = `%${q.replace(/[%_]/g, "")}%`;
    filters.push(or(
      like(services.folio, term), like(services.trackerFolio, term), like(services.clientName, term),
      like(services.agencyName, term), like(services.commercialName, term), like(services.creditNumber, term), like(services.technician, term),
      exists(db.select({ one: sql`1` }).from(serviceUnits).where(and(eq(serviceUnits.serviceId, services.id),
        or(like(serviceUnits.vin, term), like(serviceUnits.plates, term), like(serviceUnits.brand, term), like(serviceUnits.model, term))))),
    ));
  }
  return and(...filters);
}

servicesRoutes.get("/", async (c) => {
  const db = c.var.db;
  const query = listQuery.safeParse(c.req.query());
  if (!query.success) return fail(400, "Filtros inválidos.");
  const { before, limit } = query.data;
  const creator = alias(users, "creator");
  const rows = await db.select({
    id: services.id, folio: services.folio, serviceType: services.serviceType, status: services.status, version: services.version,
    agencyName: services.agencyName, agencyAddress: services.agencyAddress, clientName: services.clientName, trackerFolio: services.trackerFolio,
    appointmentDate: services.appointmentDate, appointmentTime: services.appointmentTime, technician: services.technician,
    coordinationComments: services.coordinationComments,
    pendingSince: services.pendingSince, closedAt: services.closedAt, createdAt: services.createdAt, requestDate: requestDay,
    createdByName: creator.displayName,
    orders: sql<string>`(select json_group_array(json_object('id', a.id, 'name', a.file_name)) from attachments a where a.service_id = ${services.id} and a.kind = 'order' and a.status = 'ready')`,
  }).from(services).leftJoin(creator, eq(creator.id, services.createdBy))
    .where(and(listFilters(db, query.data), before ? lt(services.id, before) : undefined))
    .orderBy(desc(services.id)).limit(limit + 1);

  const page = rows.slice(0, limit);
  const ids = page.map((r) => r.id);
  const units = ids.length
    ? await db.select({ serviceId: serviceUnits.serviceId, brand: serviceUnits.brand, model: serviceUnits.model, version: serviceUnits.version, year: serviceUnits.year, vin: serviceUnits.vin })
      .from(serviceUnits).where(inArray(serviceUnits.serviceId, ids)).orderBy(asc(serviceUnits.position))
    : [];
  return c.json({
    services: page.map((s) => {
      const own = units.filter((u) => u.serviceId === s.id);
      return { ...s, orders: JSON.parse(s.orders || "[]") as { id: string; name: string }[], firstUnit: own[0] ?? null, unitCount: own.length };
    }),
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
  });
});

/** Indicadores con los mismos filtros del listado (para "Servicios"). */
servicesRoutes.get("/stats", async (c) => {
  const db = c.var.db;
  const query = listQuery.safeParse(c.req.query());
  if (!query.success) return fail(400, "Filtros inválidos.");
  const where = listFilters(db, query.data);
  const today = mexicoDate();
  const month = query.data.month ?? today.slice(0, 7);
  const [byTypeStatus, late, rescheduled] = await Promise.all([
    db.select({ type: services.serviceType, status: services.status, total: count() }).from(services).where(where)
      .groupBy(services.serviceType, services.status),
    db.select({ total: count() }).from(services).where(and(where, eq(services.status, "pendiente"), sql`${requestDay} < ${today}`)),
    db.select({ total: countDistinct(serviceEvents.serviceId) }).from(serviceEvents).innerJoin(services, eq(services.id, serviceEvents.serviceId))
      .where(and(where, eq(serviceEvents.type, "rescheduled"),
        sql`strftime('%Y-%m', ${serviceEvents.createdAt} / 1000, 'unixepoch', '-6 hours') = ${month}`)),
  ]);
  const byStatus: Partial<Record<Status, number>> = {};
  for (const r of byTypeStatus) byStatus[r.status] = (byStatus[r.status] ?? 0) + r.total;
  return c.json({ byTypeStatus, byStatus, pendingLate: late[0]?.total ?? 0, rescheduledInMonth: rescheduled[0]?.total ?? 0, month });
});

servicesRoutes.get("/technicians", async (c) => {
  const rows = await c.var.db.selectDistinct({ name: services.technician }).from(services)
    .where(sql`${services.technician} is not null and ${services.technician} <> ''`).orderBy(asc(services.technician)).limit(300);
  return c.json({ technicians: rows.map((r) => r.name!) });
});

/** Agenda: fecha de cita de Tracker o, si aún no hay cita, la fecha solicitada (como el CRM original). */
servicesRoutes.get("/agenda", async (c) => {
  const db = c.var.db;
  const range = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(c.req.query());
  if (!range.success) return fail(400, "Rango de fechas inválido.");
  const { from, to } = range.data;
  const day = sql<string>`coalesce(${services.appointmentDate}, ${requestDay})`;
  const rows = await db.select({
    id: services.id, folio: services.folio, serviceType: services.serviceType, status: services.status,
    appointmentDate: services.appointmentDate, appointmentTime: services.appointmentTime, technician: services.technician,
    agencyName: services.agencyName, agencyAddress: services.agencyAddress, municipality: services.municipality,
    resultComments: services.resultComments, requestDate: requestDay, day,
    pauseReason: sql<string | null>`(select reason from service_events e where e.service_id = ${services.id} and e.type = 'paused' order by e.id desc limit 1)`,
  }).from(services)
    .where(sql`${day} between ${from} and ${to}`)
    .orderBy(asc(day), asc(services.appointmentTime)).limit(2000);
  const ids = rows.map((r) => r.id);
  const units = ids.length ? await db.select({ serviceId: serviceUnits.serviceId, brand: serviceUnits.brand, model: serviceUnits.model, version: serviceUnits.version,
    year: serviceUnits.year, vin: serviceUnits.vin, plates: serviceUnits.plates, termMonths: serviceUnits.termMonths })
    .from(serviceUnits).where(inArray(serviceUnits.serviceId, ids)).orderBy(asc(serviceUnits.position)) : [];
  return c.json({ services: rows.map((r) => ({ ...r, units: units.filter((u) => u.serviceId === r.id) })) });
});

servicesRoutes.get("/:id", async (c) => {
  const db = c.var.db;
  const id = parseId(c.req.param("id"));
  const service = await loadService(db, id);
  const [units, events, files] = await Promise.all([
    db.select().from(serviceUnits).where(eq(serviceUnits.serviceId, id)).orderBy(asc(serviceUnits.position)),
    db.select({
      id: serviceEvents.id, cycle: serviceEvents.cycle, type: serviceEvents.type, reason: serviceEvents.reason, data: serviceEvents.data,
      createdAt: serviceEvents.createdAt, actorName: users.displayName, actorRole: users.role,
    }).from(serviceEvents).leftJoin(users, eq(users.id, serviceEvents.actorId))
      .where(eq(serviceEvents.serviceId, id)).orderBy(asc(serviceEvents.id)),
    db.select({
      id: attachments.id, cycle: attachments.cycle, kind: attachments.kind, fileName: attachments.fileName, mimeType: attachments.mimeType,
      size: attachments.size, originalSize: attachments.originalSize, createdAt: attachments.createdAt, uploadedBy: attachments.uploadedBy,
      hasThumb: sql<boolean>`${attachments.thumbKey} IS NOT NULL`.mapWith(Boolean),
      uploaderName: users.displayName,
    }).from(attachments).leftJoin(users, eq(users.id, attachments.uploadedBy))
      .where(and(eq(attachments.serviceId, id), eq(attachments.status, "ready"))).orderBy(asc(attachments.createdAt)),
  ]);
  const [creator] = service.createdBy
    ? await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, service.createdBy)) : [];
  return c.json({ service: { ...service, createdByName: creator?.displayName ?? null }, units, events, attachments: files });
});

// ---------- Custom Lab: alta y edición ----------

servicesRoutes.post("/", async (c) => {
  const { db, user } = c.var;
  ensure(can.createService(actorOf(user)), "Solo Custom Lab puede agendar servicios.");
  const input = await parseBody(c.req.raw, serviceSchema);
  const agency = await resolveAgency(db, input);
  const [created] = await db.insert(services).values({ ...(await requestFields(db, null, input)), ...agency, createdBy: user.id }).returning();
  const service = created!;
  try {
    const unit = input.units[0]!;
    await db.batch([
      eventInsert(db, { serviceId: service.id, version: 0, type: "created", actorId: user.id }),
      ...input.units.map((u, i) => unitInsert(db, service.id, 0, u, i)),
      notifyInsert(db, {
        serviceId: service.id, version: 0, roles: ["tracker", "results"], title: "Nueva solicitud de Custom Lab",
        message: `${label(service)} · ${unit.brand} ${unit.model}${input.units.length > 1 ? ` (+${input.units.length - 1})` : ""}. Pendiente de coordinación.`,
      }),
    ]);
  } catch (error) {
    await db.delete(services).where(eq(services.id, service.id));
    throw error;
  }
  return c.json({ service }, 201);
});

servicesRoutes.put("/:id", async (c) => {
  const { db, user } = c.var;
  const id = parseId(c.req.param("id"));
  const body = await parseBody(c.req.raw, z.object({ version: z.number().int() }).loose());
  const input = serviceSchema.safeParse(body);
  if (!input.success) return fail(400, input.error.issues[0]?.message ?? "Datos inválidos.");
  const current = await loadService(db, id);
  ensure(can.editService(actorOf(user), current.status), "El servicio está terminado o no tienes permiso para editarlo.");
  checkVersion(current, body.version);
  const agency = await resolveAgency(db, input.data);
  const service = await commit(db, current, { ...(await requestFields(db, id, input.data)), ...agency }, (next) => [
    db.delete(serviceUnits).where(and(eq(serviceUnits.serviceId, id),
      exists(db.select({ one: sql`1` }).from(services).where(atVersion(id, next))))),
    ...input.data.units.map((u, i) => unitInsert(db, id, next, u, i)),
    eventInsert(db, { serviceId: id, version: next, type: "updated", actorId: user.id }),
  ]);
  return c.json({ service });
});

// ---------- ATC Tracker: coordinación ----------

servicesRoutes.post("/:id/coordinate", async (c) => {
  const { db, user } = c.var;
  const id = parseId(c.req.param("id"));
  const input = await parseBody(c.req.raw, coordinateSchema);
  const current = await loadService(db, id);
  const actor = actorOf(user);
  ensure(can.coordinate(actor, current.status), "El servicio está pausado, terminado o no tienes permiso para coordinarlo.");
  checkVersion(current, input.version);

  const note = await noteFields(db, id, input.commentsDoc);
  if (input.action === "cancelado" && !note.text) return fail(400, "Falta el motivo de cancelación.");
  const base = { trackerFolio: input.trackerFolio, coordinationComments: note.text || null, coordinationDoc: note.json, coordinatedAt: new Date() };
  let values: Partial<typeof services.$inferInsert>;
  let type: "in_progress" | "cancelled" | "coordinated" | "coordination_updated" | "rescheduled";
  let notice: { roles: ("custom_lab" | "results" | "tracker")[]; title: string } | null = null;

  if (input.action === "en_proceso" || input.action === "cancelado") {
    values = { ...base, status: input.action, appointmentDate: null, appointmentTime: null, technician: null };
    type = input.action === "en_proceso" ? "in_progress" : "cancelled";
    if (input.action === "cancelado") notice = { roles: ["custom_lab", "results"], title: "Servicio cancelado por ATC" };
  } else {
    const schedule = { appointmentDate: input.appointmentDate, appointmentTime: input.appointmentTime, technician: input.technician };
    if (input.action === "reagendar") {
      ensure(can.reschedule(actor, current.status), "Solo se puede reagendar una cita activa.");
      if (current.appointmentDate === input.appointmentDate && current.appointmentTime === input.appointmentTime)
        return fail(400, "Para reagendar, cambia la fecha o la hora de la cita.");
      values = { ...base, ...schedule, status: "reagendado" };
      type = "rescheduled";
      notice = { roles: ["custom_lab", "results"], title: "Servicio reagendado por ATC" };
    } else {
      const wasScheduled = isScheduled(current.status);
      values = { ...base, ...schedule, status: wasScheduled ? current.status : "coordinado" };
      type = wasScheduled ? "coordination_updated" : "coordinated";
      notice = { roles: ["custom_lab", "results"], title: wasScheduled ? "Coordinación actualizada" : "Servicio coordinado por ATC" };
    }
  }

  const changed = (Object.keys(values) as (keyof ServiceRow)[]).some((k) => k !== "coordinatedAt" && current[k] !== values[k as keyof typeof values]);
  if (!changed) return c.json({ service: current });

  const when = values.appointmentDate ? ` · Cita ${values.appointmentDate} ${values.appointmentTime}` : "";
  const service = await commit(db, current, values, (next) => [
    eventInsert(db, {
      serviceId: id, version: next, type, actorId: user.id,
      data: { trackerFolio: input.trackerFolio, appointmentDate: values.appointmentDate ?? null, appointmentTime: values.appointmentTime ?? null,
        technician: values.technician ?? null, comments: note.text || null, commentsDoc: note.json,
        previous: { appointmentDate: current.appointmentDate, appointmentTime: current.appointmentTime, technician: current.technician } },
    }),
    ...(notice ? [notifyInsert(db, { serviceId: id, version: next, roles: notice.roles, title: notice.title, message: `${label(current)}${when}` })] : []),
  ]);
  return c.json({ service });
});

// ---------- Resultados ----------

servicesRoutes.post("/:id/result", async (c) => {
  const { db, user } = c.var;
  const id = parseId(c.req.param("id"));
  const input = await parseBody(c.req.raw, resultSchema);
  const current = await loadService(db, id);
  ensure(can.recordResult(actorOf(user), current.status), "Solo se puede registrar el resultado cuando ATC haya coordinado el servicio.");
  checkVersion(current, input.version);
  if (current.status === input.result && (current.resultComments ?? "") === input.comments) return c.json({ service: current });
  const correcting = isFinished(current.status);
  const service = await commit(db, current, {
    status: input.result, resultComments: input.comments || null, closedAt: current.closedAt ?? new Date(),
  }, (next) => [
    eventInsert(db, { serviceId: id, version: next, type: correcting ? "result_corrected" : "result", actorId: user.id,
      data: { result: input.result, comments: input.comments || null, previous: correcting ? current.status : null } }),
    notifyInsert(db, { serviceId: id, version: next, roles: ["custom_lab", "tracker"],
      title: correcting ? "Resultado corregido" : `Servicio ${STATUSES[input.result].toLowerCase()}`,
      message: `${label(current)}${input.comments ? ` · ${input.comments.slice(0, 140)}` : ""}` }),
  ]);
  return c.json({ service });
});

// ---------- Pausar / reactivar / reabrir ----------

const clearedCoordination = {
  trackerFolio: null, appointmentDate: null, appointmentTime: null, technician: null, coordinationComments: null, coordinationDoc: null, coordinatedAt: null,
} as const;

servicesRoutes.post("/:id/lifecycle", async (c) => {
  const { db, user } = c.var;
  const id = parseId(c.req.param("id"));
  const input = await parseBody(c.req.raw, lifecycleSchema);
  const current = await loadService(db, id);
  const actor = actorOf(user);
  checkVersion(current, input.version);
  const now = new Date();
  let values: Partial<typeof services.$inferInsert>;
  let type: "paused" | "resumed" | "reopened";
  let notice: { roles: ("custom_lab" | "results" | "tracker")[]; title: string };

  if (input.action === "pause") {
    ensure(can.pause(actor, current.status), "Este servicio no se puede pausar.");
    values = { status: "pausado" };
    type = "paused";
    notice = { roles: ["custom_lab", "tracker", "results"], title: "Servicio pausado" };
  } else if (input.action === "resume") {
    ensure(can.resume(actor, current.status), "Este servicio no está pausado o no tienes permiso.");
    values = { status: "pendiente", ...clearedCoordination, pendingSince: now };
    type = "resumed";
    notice = { roles: ["custom_lab", "tracker"], title: "Servicio reactivado · Pendiente de coordinar" };
  } else {
    ensure(can.reopen(actor, current.status),
      current.status === "realizado" ? "Solo usuarios autorizados pueden reabrir folios realizados." : "Solo se pueden reabrir folios terminados.");
    values = { status: "pendiente", ...clearedCoordination, resultComments: null, closedAt: null, pendingSince: now, cycle: current.cycle + 1 };
    type = "reopened";
    notice = { roles: ["tracker", "custom_lab"], title: "Folio reabierto por Resultados" };
  }
  const service = await commit(db, current, values, (next) => [
    eventInsert(db, { serviceId: id, version: next, type, actorId: user.id, reason: input.reason, data: { previousStatus: current.status } }),
    notifyInsert(db, { serviceId: id, version: next, roles: notice.roles, title: notice.title, message: `${label(current)} · ${input.reason.slice(0, 140)}`, exceptUserId: user.id }),
  ]);
  return c.json({ service });
});

// ---------- Google Sheets: "Plan Detallado CL" ----------

servicesRoutes.post("/:id/sheet", async (c) => {
  const { db, user } = c.var;
  ensure(can.syncSheet(actorOf(user)), "Tu usuario no tiene permiso para sincronizar con Google Sheets.");
  const id = parseId(c.req.param("id"));
  const input = await parseBody(c.req.raw, sheetSyncSchema);
  const service = await loadService(db, id);
  const units = await db.select().from(serviceUnits).where(eq(serviceUnits.serviceId, id)).orderBy(asc(serviceUnits.position));
  const unit = units[input.unitIndex];
  if (!unit) return fail(400, "Selecciona una unidad válida.");
  const { data, wroteAppointmentDate } = sheetData(input.row, service, unit, FUELS[unit.fuel]);
  try {
    const updatedCells = await writeRow(c.env.CUSTOM_LAB_SHEETS_ACCOUNT, data);
    return c.json({ row: input.row, updatedCells, wroteAppointmentDate });
  } catch (error) {
    if (error instanceof SheetError) return fail(error.status, error.message);
    throw error;
  }
});

// ---------- Eliminación ----------

servicesRoutes.delete("/:id", async (c) => {
  const { db, user } = c.var;
  ensure(can.deleteService(actorOf(user)), "No tienes permiso para eliminar registros.");
  const id = parseId(c.req.param("id"));
  const { folio } = await parseBody(c.req.raw, z.object({ folio: z.string() }));
  const current = await loadService(db, id);
  if (current.folio !== folio) return fail(409, "El folio no coincide. Actualiza la página antes de eliminar.");
  // Primero los archivos: si R2 falla, el registro sigue disponible para reintentar.
  await deletePrefix(c.env.FILES, `services/${id}/`);
  await db.delete(services).where(eq(services.id, id)); // unidades, eventos, archivos y avisos caen en cascada
  return c.json({ deleted: true });
});
