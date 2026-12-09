import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { agencies } from "../db/schema";
import type { AppEnv } from "../lib/http";

export const agencyRoutes = new Hono<AppEnv>();

agencyRoutes.get("/", async (c) => {
  const rows = await c.var.db.select().from(agencies).where(eq(agencies.active, true)).orderBy(asc(agencies.commercialName));
  c.header("Cache-Control", "private, max-age=300");
  return c.json({ agencies: rows });
});
