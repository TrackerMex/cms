import { categoryOf } from "@shared/domain";

export type CompressionResult = {
  file: File;
  originalSize: number;
  thumbnail: Blob | null;
  /** Libera archivos temporales (p. ej. videos escritos en disco) después de subir. */
  cleanup?: () => Promise<void>;
};

/** Comprime en el navegador antes de subir. Si algo falla, se sube el archivo original. */
export async function optimizeFile(file: File, onProgress?: (fraction: number) => void, options: { maxImageSide?: number } = {}): Promise<CompressionResult> {
  const originalSize = file.size;
  const type = normalizeType(file);
  const typed = type === file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
  try {
    switch (categoryOf(type)) {
      case "image": {
        const r = await (await import("./image")).compressImage(typed, options.maxImageSide);
        return { ...r, originalSize };
      }
      case "video": {
        const r = await (await import("./video")).compressVideo(typed, onProgress);
        return { ...r, originalSize };
      }
      case "pdf":
        return { file: await (await import("./pdf")).compressPdf(typed, onProgress), originalSize, thumbnail: null };
      default:
        return { file: typed, originalSize, thumbnail: null };
    }
  } catch (error) {
    console.warn("No se pudo optimizar el archivo; se sube el original.", error);
    return { file: typed, originalSize, thumbnail: null };
  }
}

/** Algunos sistemas no reportan el tipo (p. ej. HEIC en Windows): se deduce por extensión. */
function normalizeType(file: File) {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  return ({ heic: "image/heic", heif: "image/heif", mov: "video/quicktime", mp4: "video/mp4", pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as Record<string, string>)[ext ?? ""] ?? "";
}
