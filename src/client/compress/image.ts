// Fotos → WebP con la MISMA resolución (hasta MAX_SIDE), sin metadatos EXIF y con la orientación aplicada.
// Las HEIC de iPhone se decodifican (nativo en Safari; heic2any en Chrome/Firefox) y también pasan a WebP,
// así cualquier navegador puede verlas.
import { encodeCanvas, thumbnailFrom } from "./canvas";

const MAX_SIDE = 4096; // por encima los celulares se quedan sin memoria al decodificar
const QUALITY = 0.78; // sin diferencia visible en fotos de evidencia; ~20 % menos que 0.85

export type ImageResult = { file: File; thumbnail: Blob | null };

const isHeic = (file: File) => /^image\/hei[cf]$/.test(file.type) || /\.hei[cf]$/i.test(file.name);

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    if (!isHeic(file)) throw error;
    const { default: heic2any } = await import("heic2any"); // ~1.3 MB, solo se descarga si hace falta
    const png = (await heic2any({ blob: file, toType: "image/png" })) as Blob; // intermedio sin pérdida
    return createImageBitmap(png);
  }
}

export async function compressImage(file: File, maxSide = MAX_SIDE): Promise<ImageResult> {
  const bitmap = await decode(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const thumbnail = await thumbnailFrom(bitmap, bitmap.width, bitmap.height);

    // Fotos ya pequeñas: solo miniatura (salvo HEIC, que siempre se convierte para poder verse).
    if (file.size < 120 * 1024 && !isHeic(file) && scale === 1) return { file, thumbnail };

    const blob = await encodeCanvas(bitmap, width, height, "image/webp", QUALITY);
    // Safari antiguo devuelve PNG si no soporta WebP: entonces JPEG.
    const output = blob.type === "image/webp" ? blob : await encodeCanvas(bitmap, width, height, "image/jpeg", 0.8);
    const ext = output.type === "image/webp" ? ".webp" : ".jpg";
    if (!isHeic(file) && scale === 1 && output.size >= file.size * 0.9) return { file, thumbnail };
    return { file: new File([output], file.name.replace(/\.[^.]+$/, "") + ext, { type: output.type, lastModified: file.lastModified }), thumbnail };
  } finally {
    bitmap.close();
  }
}
