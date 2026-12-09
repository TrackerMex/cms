import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import { firstError } from "../../shared/schemas";
import type { Actor } from "../../shared/domain";
import type { UserRow } from "../db/schema";
import type { Db } from "../db/client";

export type SessionUser = Pick<UserRow, "id" | "username" | "displayName" | "organization" | "role" | "canDeleteServices" | "canReopenCompleted" | "canSyncSheet">;
export type AppEnv = { Bindings: Env; Variables: { db: Db; user: SessionUser } };

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503, message: string): never => {
  throw new HTTPException(status, { message });
};

export async function parseBody<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try { body = await request.json(); } catch { fail(400, "El cuerpo de la petición no es JSON válido."); }
  const result = schema.safeParse(body);
  if (!result.success) fail(400, firstError(result.error));
  return result.data as z.infer<S>;
}

export function parseId(value: string | undefined) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) fail(400, "Identificador inválido.");
  return id;
}

export const actorOf = (u: SessionUser): Actor => ({ role: u.role, canDeleteServices: u.canDeleteServices, canReopenCompleted: u.canReopenCompleted, canSyncSheet: u.canSyncSheet });

export function ensure(condition: boolean, message = "No tienes permiso para esta acción."): asserts condition {
  if (!condition) fail(403, message);
}
