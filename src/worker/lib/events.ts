// Bitácora y notificaciones que se escriben en el MISMO batch (transacción D1) que el
// cambio del servicio. Ambas inserciones están condicionadas a que el servicio tenga la
// versión resultante del UPDATE: si el bloqueo optimista falla, no se registra nada.
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Role } from "../../shared/domain";
import type { Db } from "../db/client";
import { notifications, serviceEvents, services, users, type EventType } from "../db/schema";

// INSERT … SELECT en Drizzle exige todas las columnas en el orden de la tabla.
export const NULL_ID = () => sql<number>`NULL`.as("id");
export const NOW_MS = () => sql<Date>`(unixepoch('subsec') * 1000)`.as("created_at");

const atVersion = (serviceId: number, version: number) => and(eq(services.id, serviceId), eq(services.version, version));

export function eventInsert(db: Db, p: {
  serviceId: number; version: number; type: EventType; actorId: number | null; reason?: string | null; data?: Record<string, unknown>;
}) {
  return db.insert(serviceEvents).select(
    db.select({
      id: NULL_ID(),
      serviceId: services.id,
      cycle: services.cycle,
      type: sql<EventType>`${p.type}`.as("type"),
      actorId: sql<number | null>`${p.actorId}`.as("actor_id"),
      reason: sql<string | null>`${p.reason ?? null}`.as("reason"),
      data: sql<string | null>`${p.data ? JSON.stringify(p.data) : null}`.as("data"),
      createdAt: NOW_MS(),
    }).from(services).where(atVersion(p.serviceId, p.version)),
  );
}

export function notifyInsert(db: Db, p: {
  serviceId: number; version: number; roles: Role[]; title: string; message: string; exceptUserId?: number;
}) {
  return db.insert(notifications).select(
    db.select({
      id: NULL_ID(),
      userId: users.id,
      serviceId: services.id,
      title: sql<string>`${p.title}`.as("title"),
      message: sql<string>`${p.message}`.as("message"),
      dedupeKey: sql<string | null>`NULL`.as("dedupe_key"),
      readAt: sql<Date | null>`NULL`.as("read_at"),
      createdAt: NOW_MS(),
    }).from(users)
      .innerJoin(services, atVersion(p.serviceId, p.version))
      .where(and(eq(users.active, true), inArray(users.role, p.roles), p.exceptUserId ? sql`${users.id} <> ${p.exceptUserId}` : undefined)),
  );
}
