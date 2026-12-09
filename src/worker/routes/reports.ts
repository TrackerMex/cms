import { and, count, countDistinct, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { CAMPOS_SOURCE, parseCampos, trackerRows } from "../../shared/campos";
import { mexicoDate } from "../../shared/domain";
import { serviceEvents, services } from "../db/schema";
import { fail, type AppEnv } from "../lib/http";

export const reportRoutes = new Hono<AppEnv>();

const DAY = 86_400_000;
const MX_OFFSET = 6 * 3_600_000; // Ciudad de México: UTC-6 todo el año (sin horario de verano desde 2022)
const plusDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Inicio de un día de CDMX como Date (UTC). */
const mxStart = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + MX_OFFSET);

/** Resumen de operación del CRM para Inicio e Informes. */
reportRoutes.get("/summary", async (c) => {
  const db = c.var.db;
  const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })
    .safeParse(c.req.query());
  if (!q.success) return fail(400, "Parámetros inválidos.");
  const today = mexicoDate();
  const month = q.data.month ?? today.slice(0, 7);
  const monthStart = mxStart(`${month}-01`);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const nextMonth = mxStart(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10));
  const thisMonthStart = mxStart(`${today.slice(0, 7)}-01`);

  const requestDay = sql<string>`strftime('%Y-%m-%d', ${services.createdAt} / 1000, 'unixepoch', '-6 hours')`;
  const [byTypeStatus, todayRows, upcoming, pendingResults, closedThisMonth, rescheduled, requested] = await Promise.all([
    db.select({ type: services.serviceType, status: services.status, total: count() }).from(services).groupBy(services.serviceType, services.status),
    db.select({ type: services.serviceType, status: services.status, total: count() }).from(services)
      .where(eq(services.appointmentDate, today)).groupBy(services.serviceType, services.status),
    db.select({ total: count(), first: sql<string | null>`min(${services.appointmentDate})` }).from(services)
      .where(and(inArray(services.status, ["coordinado", "reagendado"]), gte(services.appointmentDate, today), lte(services.appointmentDate, plusDays(today, 6)))),
    db.select({ total: count() }).from(services).where(inArray(services.status, ["coordinado", "reagendado"])),
    db.select({ total: count() }).from(services)
      .where(and(inArray(services.status, ["realizado", "no_realizado"]), gte(services.closedAt, thisMonthStart))),
    db.select({ total: countDistinct(serviceEvents.serviceId) }).from(serviceEvents)
      .where(and(eq(serviceEvents.type, "rescheduled"), gte(serviceEvents.createdAt, monthStart), lt(serviceEvents.createdAt, nextMonth))),
    db.select({
      today: sql<number>`sum(${requestDay} = ${today})`,
      month: sql<number>`sum(substr(${requestDay}, 1, 7) = ${today.slice(0, 7)})`,
      week: sql<number>`sum(${requestDay} between ${today} and ${plusDays(today, 7)})`,
    }).from(services),
  ]);

  return c.json({
    today, month,
    byTypeStatus, todayByTypeStatus: todayRows,
    upcoming: upcoming[0]?.total ?? 0, firstUpcoming: upcoming[0]?.first ?? null,
    pendingResults: pendingResults[0]?.total ?? 0,
    closedThisMonth: closedThisMonth[0]?.total ?? 0,
    rescheduledInMonth: rescheduled[0]?.total ?? 0,
    requestedToday: Number(requested[0]?.today ?? 0), requestedThisMonth: Number(requested[0]?.month ?? 0), requestedWeek: Number(requested[0]?.week ?? 0),
  });
});

const CAMPOS_TTL = 300; // segundos: la hoja publicada se consulta como máximo cada 5 minutos por zona
const MAX_CSV = 5 * 1024 * 1024;

/** Histórico de "Plan Detallado Custom Lab" (Google Sheets publicado como CSV), parseado en el servidor. */
reportRoutes.get("/campos", async (c) => {
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request("https://cache.internal/reports/campos/v1");
  const fresh = c.req.query("refresh") === "1";
  if (!fresh) {
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
  }
  let text: string;
  try {
    const res = await fetch(CAMPOS_SOURCE, { signal: AbortSignal.timeout(20_000), redirect: "follow" });
    if (!res.ok) throw new Error(String(res.status));
    if (Number(res.headers.get("content-length") ?? 0) > MAX_CSV) throw new Error("demasiado grande");
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_CSV) throw new Error("demasiado grande");
    text = new TextDecoder().decode(buffer);
  } catch {
    return fail(502, "No se pudo consultar la hoja publicada de Custom Lab. Intenta más tarde.");
  }
  let rows;
  try { rows = trackerRows(parseCampos(text)); } catch (error) {
    return fail(502, error instanceof Error ? error.message : "La hoja publicada no tiene el formato esperado.");
  }
  const body = JSON.stringify({ rows, fetchedAt: new Date().toISOString() });
  c.executionCtx.waitUntil(cache.put(cacheKey, new Response(body, {
    headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${CAMPOS_TTL}` },
  })));
  return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
});
