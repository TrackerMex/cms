// Acceso a R2. Dos modos de subida:
//  1. URL prefirmada (S3 API de R2): el navegador sube directo al bucket, sin pasar por el Worker.
//     Se activa al configurar R2_ACCOUNT_ID, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY.
//  2. A través del Worker (respaldo y desarrollo local): se transmite en streaming a R2, ~100 MB máx.
import { AwsClient } from "aws4fetch";

type StorageSecrets = { R2_ACCOUNT_ID?: string; R2_ACCESS_KEY_ID?: string; R2_SECRET_ACCESS_KEY?: string };
const secrets = (env: Env) => env as Env & StorageSecrets;

export const WORKER_UPLOAD_LIMIT = 95 * 1024 * 1024;
const PRESIGN_SECONDS = 60 * 60;

export function directUploadsEnabled(env: Env) {
  const s = secrets(env);
  return Boolean(s.R2_ACCOUNT_ID && s.R2_ACCESS_KEY_ID && s.R2_SECRET_ACCESS_KEY);
}

export async function presignPut(env: Env, key: string) {
  const s = secrets(env);
  const client = new AwsClient({ accessKeyId: s.R2_ACCESS_KEY_ID!, secretAccessKey: s.R2_SECRET_ACCESS_KEY!, service: "s3", region: "auto" });
  const url = new URL(`https://${s.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}/${key}`);
  url.searchParams.set("X-Amz-Expires", String(PRESIGN_SECONDS));
  const signed = await client.sign(new Request(url, { method: "PUT" }), { aws: { signQuery: true } });
  return signed.url;
}

export function attachmentKey(serviceId: number, attachmentId: string, fileName: string) {
  const ext = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) : "bin";
  return `services/${serviceId}/${attachmentId}.${ext}`;
}

const MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  "application/pdf": (b) => String.fromCharCode(...b.slice(0, 5)) === "%PDF-",
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
  "image/heic": (b) => String.fromCharCode(...b.slice(4, 8)) === "ftyp",
  "image/heif": (b) => String.fromCharCode(...b.slice(4, 8)) === "ftyp",
  "video/mp4": (b) => String.fromCharCode(...b.slice(4, 8)) === "ftyp",
  "video/quicktime": (b) => ["ftyp", "moov", "mdat", "wide", "free"].includes(String.fromCharCode(...b.slice(4, 8))),
  "video/webm": (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
};

/** Comprueba que el objeto subido exista, pese lo declarado y que su contenido coincida con el tipo. */
export async function verifyUploadedObject(bucket: R2Bucket, key: string, mime: string, size: number) {
  const object = await bucket.get(key, { range: { offset: 0, length: 16 } });
  if (!object) return "El archivo no llegó al almacenamiento. Intenta subirlo de nuevo.";
  if (object.size !== size) return "El archivo llegó incompleto. Intenta subirlo de nuevo.";
  const head = new Uint8Array(await object.arrayBuffer());
  if (!MAGIC[mime]?.(head)) return "El contenido del archivo no coincide con su tipo.";
  return null;
}

/** Sirve un objeto de R2 con soporte de Range (necesario para adelantar videos). */
export async function serveObject(bucket: R2Bucket, key: string, request: Request, meta: { mimeType: string; fileName: string; download: boolean }) {
  const object = await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return new Response("Archivo no disponible.", { status: 404 });
  const headers = new Headers({
    "Content-Type": meta.mimeType,
    "Content-Disposition": `${meta.download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
    // El contenido de un id nunca cambia: el navegador lo guarda y no lo vuelve a descargar.
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    ETag: object.httpEtag,
  });
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && request.headers.has("range")) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix ?? range.length ?? object.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

export async function deletePrefix(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    const keys = page.objects.map((o) => o.key);
    if (keys.length) await bucket.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
