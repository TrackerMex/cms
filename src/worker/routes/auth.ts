import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { loginSchema } from "../../shared/schemas";
import { users } from "../db/schema";
import { endSession, requireUser, startSession } from "../lib/auth";
import { fail, parseBody, type AppEnv } from "../lib/http";
import { verifyPassword } from "../lib/password";

export const authRoutes = new Hono<AppEnv>();

// Hash válido de una contraseña aleatoria: se usa cuando el usuario no existe para que
// la respuesta tarde lo mismo y no revele qué usuarios existen.
const DUMMY_HASH = "pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";

authRoutes.post("/login", async (c) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  if (c.env.LOGIN_LIMITER) {
    const { success } = await c.env.LOGIN_LIMITER.limit({ key: ip });
    if (!success) return fail(429, "Demasiados intentos. Espera un minuto e inténtalo de nuevo.");
  }
  const { username, password, organization } = await parseBody(c.req.raw, loginSchema);
  const [user] = await c.var.db.select().from(users).where(eq(users.username, username));
  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  // Como en el CRM original, la empresa elegida en el login debe coincidir con la del usuario.
  const company = user?.role === "custom_lab" ? "custom_lab" : "tracker";
  if (!user || !valid || !user.active || (organization && organization !== company)) return fail(401, "Empresa, usuario o contraseña incorrectos.");
  await startSession(c, user.id);
  return c.json({ user: publicUser(user) });
});

authRoutes.post("/logout", async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

authRoutes.get("/me", requireUser, (c) => c.json({ user: publicUser(c.var.user) }));

function publicUser(u: Pick<typeof users.$inferSelect, "id" | "username" | "displayName" | "organization" | "role" | "canDeleteServices" | "canReopenCompleted" | "canSyncSheet">) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, organization: u.organization, role: u.role,
    canDeleteServices: u.canDeleteServices, canReopenCompleted: u.canReopenCompleted, canSyncSheet: u.canSyncSheet,
  };
}
