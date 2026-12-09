import { and, count, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { notifications } from "../db/schema";
import { parseBody, type AppEnv } from "../lib/http";

export const notificationRoutes = new Hono<AppEnv>();

notificationRoutes.get("/", async (c) => {
  const { db, user } = c.var;
  const [items, [unread]] = await Promise.all([
    db.select().from(notifications).where(eq(notifications.userId, user.id)).orderBy(desc(notifications.id)).limit(50),
    db.select({ total: count() }).from(notifications).where(and(eq(notifications.userId, user.id), isNull(notifications.readAt))),
  ]);
  c.header("Cache-Control", "private, no-store");
  return c.json({ notifications: items, unreadCount: unread?.total ?? 0 });
});

notificationRoutes.post("/read", async (c) => {
  const { db, user } = c.var;
  const input = await parseBody(c.req.raw, z.union([z.object({ all: z.literal(true) }), z.object({ id: z.number().int().positive() })]));
  const rows = await db.update(notifications).set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt), "id" in input ? eq(notifications.id, input.id) : undefined))
    .returning({ id: notifications.id });
  return c.json({ updated: rows.length });
});
