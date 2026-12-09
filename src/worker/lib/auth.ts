import { and, eq, gt } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import { sessions, users } from "../db/schema";
import { getDb, type Db } from "../db/client";
import { randomToken, sha256Hex } from "./password";
import { fail, type AppEnv, type SessionUser } from "./http";

const COOKIE = "__Host-session";
const SESSION_MS = 12 * 60 * 60 * 1000; // 12 h
const RENEW_BEFORE_MS = 4 * 60 * 60 * 1000;

const userColumns = {
  id: users.id, username: users.username, displayName: users.displayName, organization: users.organization,
  role: users.role, canDeleteServices: users.canDeleteServices, canReopenCompleted: users.canReopenCompleted, canSyncSheet: users.canSyncSheet,
};

export async function startSession(c: Context<AppEnv>, userId: number) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await c.var.db.insert(sessions).values({ id: await sha256Hex(token), userId, expiresAt });
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", expires: expiresAt });
}

export async function endSession(c: Context<AppEnv>) {
  const token = getCookie(c, COOKIE);
  if (token) await c.var.db.delete(sessions).where(eq(sessions.id, await sha256Hex(token)));
  deleteCookie(c, COOKIE, { path: "/", secure: true });
}

async function lookup(db: Db, token: string): Promise<{ user: SessionUser; id: string; expiresAt: Date } | null> {
  const id = await sha256Hex(token);
  const [row] = await db.select({ ...userColumns, expiresAt: sessions.expiresAt }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date()), eq(users.active, true))).limit(1);
  if (!row) return null;
  const { expiresAt, ...user } = row;
  return { user, id, expiresAt };
}

/** Inyecta la conexión a la BD en todas las rutas. */
export const withDb = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", getDb(c.env));
  await next();
});

/** Exige sesión válida; renueva la sesión si está por vencer (sesión deslizante). */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  const session = token ? await lookup(c.var.db, token) : null;
  if (!session) return fail(401, "Inicia sesión para continuar.");
  if (session.expiresAt.getTime() - Date.now() < RENEW_BEFORE_MS) {
    const expiresAt = new Date(Date.now() + SESSION_MS);
    await c.var.db.update(sessions).set({ expiresAt }).where(eq(sessions.id, session.id));
    setCookie(c, COOKIE, token!, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", expires: expiresAt });
  }
  c.set("user", session.user);
  await next();
});

export { userColumns };
