// PDF: recomprime las IMÁGENES internas (lo que de verdad pesa en escaneos y PDFs con fotos)
// conservando sus dimensiones en píxeles, así la resolución y el texto escaneado quedan igual.
// Después reescribe la estructura con flujos de objetos comprimidos. pdf-lib se carga bajo demanda.
//
// Seguro por diseño: solo toca imágenes RGB o escala de grises de 8 bits sin máscaras de decodificación;
// CMYK, imágenes indexadas, máscaras y filtros raros se dejan intactos. Si no ahorra, se sube el original.

import { encodeCanvas } from "./canvas";

const JPEG_QUALITY = 0.75;
const MIN_IMAGE_BYTES = 40 * 1024;
const MIN_FLATE_PIXELS = 250_000; // las imágenes Flate pequeñas suelen ser logos/gráficos: mejor sin pérdida

export async function compressPdf(file: File, onProgress?: (fraction: number) => void): Promise<File> {
  if (file.size < 150 * 1024) return file;
  const { PDFDocument, PDFName, PDFRawStream, PDFArray, PDFNumber } = await import("pdf-lib");
  let doc: import("pdf-lib").PDFDocument;
  try {
    doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  } catch {
    return file; // cifrado o dañado
  }
  const N = (name: string) => PDFName.of(name);
  const ctx = doc.context;

  const images = ctx.enumerateIndirectObjects().filter(([, obj]) =>
    obj instanceof PDFRawStream && obj.dict.get(N("Subtype")) === N("Image") && obj.contents.length >= MIN_IMAGE_BYTES);

  let done = 0;
  for (const [ref, obj] of images) {
    onProgress?.(done++ / Math.max(1, images.length));
    const stream = obj as import("pdf-lib").PDFRawStream;
    const dict = stream.dict;
    try {
      const width = dict.lookup(N("Width"), PDFNumber).asNumber();
      const height = dict.lookup(N("Height"), PDFNumber).asNumber();
      const bpc = dict.lookupMaybe(N("BitsPerComponent"), PDFNumber)?.asNumber();
      if (bpc !== 8 || dict.has(N("Decode")) || dict.has(N("ImageMask")) || dict.has(N("Mask"))) continue;

      const components = colorComponents(dict.lookup(N("ColorSpace")));
      if (components !== 1 && components !== 3) continue;

      const filterObj = dict.lookup(N("Filter"));
      const filter = filterObj instanceof PDFArray ? (filterObj.size() === 1 ? filterObj.lookup(0) : null) : filterObj;
      let bitmap: ImageBitmap;
      if (filter === N("DCTDecode")) {
        bitmap = await createImageBitmap(new Blob([stream.contents as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
      } else if (filter === N("FlateDecode") && !dict.has(N("DecodeParms")) && width * height >= MIN_FLATE_PIXELS) {
        const raw = await inflate(stream.contents);
        if (raw.length !== width * height * components) continue;
        bitmap = await createImageBitmap(toImageData(raw, width, height, components));
      } else continue;

      if (bitmap.width !== width || bitmap.height !== height) { bitmap.close(); continue; }
      const jpeg = new Uint8Array(await (await encodeCanvas(bitmap, width, height, "image/jpeg", JPEG_QUALITY)).arrayBuffer());
      bitmap.close();
      if (jpeg.length >= stream.contents.length * 0.85) continue;

      dict.set(N("Filter"), N("DCTDecode"));
      dict.delete(N("DecodeParms"));
      dict.set(N("Length"), PDFNumber.of(jpeg.length));
      if (components === 1) dict.set(N("ColorSpace"), N("DeviceRGB")); // el canvas siempre produce JPEG a color
      ctx.assign(ref, PDFRawStream.of(dict, jpeg));
    } catch {
      // imagen con formato inesperado: se deja como estaba
    }
  }
  onProgress?.(1);

  const bytes = await doc.save({ useObjectStreams: true });
  if (bytes.byteLength >= file.size * 0.95) return file;
  return new File([bytes as Uint8Array<ArrayBuffer>], file.name, { type: "application/pdf", lastModified: file.lastModified });

  function colorComponents(cs: unknown): number | null {
    if (cs === N("DeviceRGB") || cs === N("CalRGB")) return 3;
    if (cs === N("DeviceGray") || cs === N("CalGray")) return 1;
    if (cs instanceof PDFArray && cs.size() >= 2 && cs.lookup(0) === N("ICCBased")) {
      const profile = cs.lookup(1);
      const n = profile instanceof PDFRawStream ? profile.dict.lookupMaybe(N("N"), PDFNumber)?.asNumber() : undefined;
      return n === 1 || n === 3 ? n : null;
    }
    return null;
  }
}

async function inflate(data: Uint8Array) {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toImageData(raw: Uint8Array, width: number, height: number, components: number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += components) {
    const o = i * 4;
    rgba[o] = raw[j]!;
    rgba[o + 1] = raw[components === 3 ? j + 1 : j]!;
    rgba[o + 2] = raw[components === 3 ? j + 2 : j]!;
    rgba[o + 3] = 255;
  }
  return new ImageData(rgba, width, height);
}
