import { and, count, eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  ATTACHMENT_KINDS, can, categoryOf, formatBytes, KIND_CATEGORIES, MAX_ATTACHMENTS_PER_SERVICE, MAX_BYTES,
} from "../../shared/domain";
import { uploadRequestSchema } from "../../shared/schemas";
import { attachments, serviceEvents, services } from "../db/schema";
import { actorOf, ensure, fail, parseBody, parseId, type AppEnv } from "../lib/http";
import {
  attachmentKey, directUploadsEnabled, presignPut, serveObject, verifyUploadedObject, WORKER_UPLOAD_LIMIT,
} from "../lib/storage";

export const attachmentRoutes = new Hono<AppEnv>();

const isUuid = (v: string | undefined) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

async function loadAttachment(c: { var: AppEnv["Variables"] }, id: string | undefined) {
  if (!isUuid(id)) return fail(400, "Archivo inválido.");
  const [row] = await c.var.db.select({ attachment: attachments, status: services.status, cycle: services.cycle })
    .from(attachments).innerJoin(services, eq(services.id, attachments.serviceId)).where(eq(attachments.id, id!));
  if (!row) return fail(404, "Archivo no encontrado.");
  return row;
}

/** Paso 1: registrar la subida y obtener a dónde enviar el archivo. */
attachmentRoutes.post("/services/:id/attachments", async (c) => {
  const { db, user } = c.var;
  const serviceId = parseId(c.req.param("id"));
  const input = await parseBody(c.req.raw, uploadRequestSchema);
  const [service] = await db.select({ status: services.status, cycle: services.cycle }).from(services).where(eq(services.id, serviceId));
  if (!service) return fail(404, "Servicio no encontrado.");
  ensure(can.uploadAttachment(actorOf(user), input.kind, service.status), `No puedes subir archivos a "${ATTACHMENT_KINDS[input.kind]}".`);

  const category = categoryOf(input.mimeType)!;
  if (!KIND_CATEGORIES[input.kind].includes(category)) return fail(400, `Ese tipo de archivo no se permite en "${ATTACHMENT_KINDS[input.kind]}".`);
  if (input.size > MAX_BYTES[category]) return fail(413, `El archivo supera el máximo de ${formatBytes(MAX_BYTES[category])}.`);
  const direct = directUploadsEnabled(c.env);
  if (!direct && input.size > WORKER_UPLOAD_LIMIT)
    return fail(413, `Sin subida directa a R2 configurada, el máximo es ${formatBytes(WORKER_UPLOAD_LIMIT)}.`);

  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(attachments).where(eq(attachments.serviceId, serviceId));
  if (total >= MAX_ATTACHMENTS_PER_SERVICE) return fail(400, `Se permiten hasta ${MAX_ATTACHMENTS_PER_SERVICE} archivos por servicio.`);

  const id = crypto.randomUUID();
  const r2Key = attachmentKey(serviceId, id, input.fileName);
  await db.insert(attachments).values({
    id, serviceId, cycle: service.cycle, kind: input.kind, r2Key, fileName: input.fileName, mimeType: input.mimeType,
    size: input.size, originalSize: Math.max(input.originalSize, input.size), uploadedBy: user.id,
  });
  const url = direct ? await presignPut(c.env, r2Key) : `/api/attachments/${id}/content`;
  return c.json({ id, upload: { method: "PUT", url, direct } }, 201);
});

/** Paso 2 (solo sin subida directa): el Worker transmite el cuerpo a R2 sin cargarlo en memoria. */
attachmentRoutes.put("/attachments/:aid/content", async (c) => {
  const { attachment } = await loadAttachment(c, c.req.param("aid"));
  ensure(attachment.uploadedBy === c.var.user.id && attachment.status === "pending", "Esta subida no te pertenece o ya terminó.");
  const length = Number(c.req.header("content-length"));
  if (length !== attachment.size || !c.req.raw.body) return fail(400, "El tamaño del archivo no coincide con lo registrado.");
  await c.env.FILES.put(attachment.r2Key, c.req.raw.body, { httpMetadata: { contentType: attachment.mimeType } });
  return c.body(null, 204);
});

const MAX_THUMB_BYTES = 200 * 1024;

/** Paso 2b (opcional): miniatura WebP pequeña generada en el navegador. */
attachmentRoutes.put("/attachments/:aid/thumb", async (c) => {
  const { attachment } = await loadAttachment(c, c.req.param("aid"));
  ensure(attachment.uploadedBy === c.var.user.id && attachment.status === "pending", "Esta subida no te pertenece o ya terminó.");
  const length = Number(c.req.header("content-length"));
  if (!length || length > MAX_THUMB_BYTES) return fail(413, "Miniatura demasiado grande.");
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > MAX_THUMB_BYTES || String.fromCharCode(...bytes.slice(8, 12)) !== "WEBP") return fail(400, "Miniatura inválida.");
  const thumbKey = attachment.r2Key.replace(/\.[^.]+$/, "") + ".thumb.webp";
  await c.env.FILES.put(thumbKey, bytes, { httpMetadata: { contentType: "image/webp" } });
  await c.var.db.update(attachments).set({ thumbKey }).where(eq(attachments.id, attachment.id));
  return c.body(null, 204);
});

attachmentRoutes.get("/attachments/:aid/thumb", async (c) => {
  const { attachment } = await loadAttachment(c, c.req.param("aid"));
  if (attachment.status !== "ready" || !attachment.thumbKey) return fail(404, "Sin miniatura.");
  return serveObject(c.env.FILES, attachment.thumbKey, c.req.raw, { mimeType: "image/webp", fileName: "miniatura.webp", download: false });
});

/** Paso 3: verificar el objeto en R2 y marcar el archivo como disponible. */
attachmentRoutes.post("/attachments/:aid/complete", async (c) => {
  const { db, user } = c.var;
  const { attachment } = await loadAttachment(c, c.req.param("aid"));
  ensure(attachment.uploadedBy === user.id, "Esta subida no te pertenece.");
  if (attachment.status === "ready") return c.json({ attachment });
  const problem = await verifyUploadedObject(c.env.FILES, attachment.r2Key, attachment.mimeType, attachment.size);
  if (problem) {
    await c.env.FILES.delete([attachment.r2Key, ...(attachment.thumbKey ? [attachment.thumbKey] : [])]);
    await db.delete(attachments).where(eq(attachments.id, attachment.id));
    return fail(422, problem);
  }
  if (attachment.kind === "note_image") { // las imágenes de comentarios no se anotan en la bitácora
    const [ready] = await db.update(attachments).set({ status: "ready" }).where(eq(attachments.id, attachment.id)).returning();
    return c.json({ attachment: ready });
  }
  const [ready] = await db.batch([
    db.update(attachments).set({ status: "ready" }).where(eq(attachments.id, attachment.id)).returning(),
    db.insert(serviceEvents).values({
      serviceId: attachment.serviceId, cycle: attachment.cycle, type: "attachment_added", actorId: user.id,
      data: { kind: attachment.kind, fileName: attachment.fileName, size: attachment.size, originalSize: attachment.originalSize },
    }),
  ]);
  return c.json({ attachment: ready[0] });
});

attachmentRoutes.get("/attachments/:aid/content", async (c) => {
  const { attachment, status } = await loadAttachment(c, c.req.param("aid"));
  if (attachment.status !== "ready") return fail(404, "El archivo aún no está disponible.");
  ensure(can.viewAttachment(actorOf(c.var.user), attachment.kind, status), "La orden de servicio estará disponible cuando el servicio termine.");
  return serveObject(c.env.FILES, attachment.r2Key, c.req.raw, {
    mimeType: attachment.mimeType, fileName: attachment.fileName, download: c.req.query("download") === "1",
  });
});

attachmentRoutes.delete("/attachments/:aid", async (c) => {
  const { db, user } = c.var;
  const { attachment, status, cycle } = await loadAttachment(c, c.req.param("aid"));
  ensure(
    attachment.cycle === cycle && can.uploadAttachment(actorOf(user), attachment.kind, status) &&
      (attachment.uploadedBy === user.id || user.role === "results"),
    "No puedes quitar este archivo.",
  );
  await c.env.FILES.delete([attachment.r2Key, ...(attachment.thumbKey ? [attachment.thumbKey] : [])]);
  await db.batch([
    db.delete(attachments).where(and(eq(attachments.id, attachment.id))),
    db.insert(serviceEvents).values({
      serviceId: attachment.serviceId, cycle: attachment.cycle, type: "attachment_removed", actorId: user.id,
      data: { kind: attachment.kind, fileName: attachment.fileName },
    }),
  ]);
  return c.json({ deleted: true });
});
