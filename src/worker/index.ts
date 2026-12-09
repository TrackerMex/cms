import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { cleanup, createAttentionNotices } from "./jobs";
import { requireUser, withDb } from "./lib/auth";
import type { AppEnv } from "./lib/http";
import { agencyRoutes } from "./routes/agencies";
import { attachmentRoutes } from "./routes/attachments";
import { authRoutes } from "./routes/auth";
import { notificationRoutes } from "./routes/notifications";
import { reportRoutes } from "./routes/reports";
import { servicesRoutes } from "./routes/services";

const app = new Hono<AppEnv>().basePath("/api");

app.use(secureHeaders(), csrf(), withDb);
app.route("/auth", authRoutes);

app.use("/*", requireUser);
app.route("/services", servicesRoutes);
app.route("/agencies", agencyRoutes);
app.route("/notifications", notificationRoutes);
app.route("/reports", reportRoutes);
app.route("/", attachmentRoutes);

app.notFound((c) => c.json({ error: "Ruta no encontrada." }, 404));
app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message || "Solicitud no permitida." }, error.status);
  console.error(error);
  return c.json({ error: "Ocurrió un error inesperado. Intenta nuevamente." }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(Promise.all([createAttentionNotices(env), cleanup(env)]));
  },
} satisfies ExportedHandler<Env>;

export { app };
