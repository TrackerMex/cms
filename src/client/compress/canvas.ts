// Utilidades de Canvas compartidas por los compresores.

type Drawable = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export async function encodeCanvas(source: Drawable, width: number, height: number, type: "image/webp" | "image/jpeg", quality: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d")!;
    if (type === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height); } // JPEG no tiene transparencia
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    return canvas.convertToBlob({ type, quality });
  }
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d")!;
  if (type === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), type, quality));
}

export const THUMB_SIDE = 360;

/** Miniatura WebP de ~10–30 KB para listas: evita descargar la foto completa solo para mostrar un cuadrito. */
export async function thumbnailFrom(source: Drawable, width: number, height: number): Promise<Blob | null> {
  try {
    const scale = Math.min(1, THUMB_SIDE / Math.max(width, height));
    const blob = await encodeCanvas(source, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), "image/webp", 0.7);
    return blob.type === "image/webp" && blob.size <= 150 * 1024 ? blob : null;
  } catch {
    return null;
  }
}
