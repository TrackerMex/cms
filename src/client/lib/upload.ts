import type { AttachmentKind } from "@shared/domain";
import { optimizeFile } from "../compress";
import { api, ApiError } from "./api";

export type UploadProgress = { stage: "optimizing" | "uploading" | "verifying"; fraction: number };

function put(url: string, body: Blob, withCredentials: boolean, onProgress?: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", body.type);
    xhr.withCredentials = withCredentials;
    if (onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError("La subida falló. Intenta de nuevo.", xhr.status)));
    xhr.onerror = () => reject(new ApiError("Se perdió la conexión durante la subida.", 0));
    xhr.send(body);
  });
}

/** Comprimir → registrar → subir (directo a R2 o vía Worker) → miniatura → verificar. */
export async function uploadAttachment(serviceId: number, kind: AttachmentKind, original: File, onProgress: (p: UploadProgress) => void = () => {}) {
  onProgress({ stage: "optimizing", fraction: 0 });
  // Las imágenes de comentarios se muestran a tamaño de lectura: 1600 px bastan y pesan ~4 veces menos.
  const { file, originalSize, thumbnail, cleanup } = await optimizeFile(original, (fraction) => onProgress({ stage: "optimizing", fraction }),
    kind === "note_image" ? { maxImageSide: 1600 } : {});
  try {
    const { id, upload } = await api<{ id: string; upload: { method: "PUT"; url: string; direct: boolean } }>(
      `/services/${serviceId}/attachments`,
      { method: "POST", body: { kind, fileName: file.name, mimeType: file.type, size: file.size, originalSize } },
    );
    onProgress({ stage: "uploading", fraction: 0 });
    await put(upload.url, file, !upload.direct, (fraction) => onProgress({ stage: "uploading", fraction }));
    if (thumbnail && kind !== "note_image") await put(`/api/attachments/${id}/thumb`, thumbnail, true).catch(() => undefined); // opcional
    onProgress({ stage: "verifying", fraction: 1 });
    await api(`/attachments/${id}/complete`, { method: "POST" });
    return { id, saved: originalSize - file.size, finalSize: file.size, originalSize };
  } finally {
    await cleanup?.();
  }
}

/**
 * Ejecuta subidas con límite de concurrencia: fotos y PDFs de 3 en 3; videos de uno en uno
 * (la recodificación ya usa todo el hardware del dispositivo).
 */
export function createUploadQueue() {
  const lanes = { light: { limit: 3, active: 0, queue: [] as (() => Promise<void>)[] }, video: { limit: 1, active: 0, queue: [] as (() => Promise<void>)[] } };
  const pump = (lane: (typeof lanes)["light"]) => {
    while (lane.active < lane.limit && lane.queue.length) {
      const task = lane.queue.shift()!;
      lane.active++;
      task().finally(() => { lane.active--; pump(lane); });
    }
  };
  return (file: File, task: () => Promise<void>) => {
    const lane = file.type.startsWith("video/") || /\.(mov|mp4|webm)$/i.test(file.name) ? lanes.video : lanes.light;
    lane.queue.push(task);
    pump(lane);
  };
}
