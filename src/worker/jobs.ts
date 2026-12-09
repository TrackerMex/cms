// Tareas programadas (cron cada 5 min, ver wrangler.jsonc).
import { and, eq, inArray, lt, notExists, or, sql } from "drizzle-orm";
import { attentionLevel, attentionStart, formatDuration } from "../shared/attention";
import { getDb } from "./db/client";
import { attachments, notifications, serviceEvents, services, sessions, users } from "./db/schema";

/** Avisa a ATC Tracker de solicitudes pendientes que superan 31 min, 61 min y 2 h hábiles sin atender. */
export async function createAttentionNotices(env: Env, now = Date.now()) {
  const db = getDb(env);
  const [pending, trackers] = await Promise.all([
    db.select({ id: services.id, folio: services.folio, pendingSince: services.pendingSince }).from(services).where(eq(services.status, "pendiente")),
    db.select({ id: users.id }).from(users).where(and(eq(users.role, "tracker"), eq(users.active, true))),
  ]);
  const values = pending.flatMap((s) => {
    const { minutes, threshold } = attentionLevel(attentionStart(s.pendingSince.getTime()), now);
    if (!threshold) return [];
    return trackers.map((t) => ({
      userId: t.id, serviceId: s.id,
      title: threshold >= 120 ? "Plazo de 2 horas excedido" : "Solicitud sin atender",
      message: `Folio ${s.folio} · ${formatDuration(minutes)} sin atender`,
      dedupeKey: `attention:${s.pendingSince.getTime()}:${threshold}`,
    }));
  });
  // D1 limita los parámetros por sentencia; se inserta en bloques.
  for (let i = 0; i < values.length; i += 10) {
    await db.insert(notifications).values(values.slice(i, i + 10)).onConflictDoNothing();
  }
  return values.length;
}

/** Borra subidas que nunca se completaron (más de 24 h) y sesiones vencidas. */
export async function cleanup(env: Env, now = Date.now()) {
  const db = getDb(env);
  const dayAgo = new Date(now - 24 * 3600_000);
  // Subidas abandonadas + imágenes de comentarios que se quitaron del texto (o que nunca se guardaron).
  const stale = await db.select({ id: attachments.id, r2Key: attachments.r2Key, thumbKey: attachments.thumbKey }).from(attachments)
    .where(and(lt(attachments.createdAt, dayAgo), or(
      eq(attachments.status, "pending"),
      and(eq(attachments.kind, "note_image"), notExists(db.select({ one: sql`1` }).from(services).where(and(
        eq(services.id, attachments.serviceId),
        or(sql`instr(coalesce(${services.notesDoc}, ''), ${attachments.id}) > 0`, sql`instr(coalesce(${services.coordinationDoc}, ''), ${attachments.id}) > 0`),
      ))), notExists(db.select({ one: sql`1` }).from(serviceEvents).where(and(
        eq(serviceEvents.serviceId, attachments.serviceId), sql`instr(coalesce(${serviceEvents.data}, ''), ${attachments.id}) > 0`,
      )))),
    ))).limit(500);
  if (stale.length) {
    await env.FILES.delete(stale.flatMap((a) => (a.thumbKey ? [a.r2Key, a.thumbKey] : [a.r2Key])));
    await db.delete(attachments).where(inArray(attachments.id, stale.map((a) => a.id)));
  }
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date(now)));
}
