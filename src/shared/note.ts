// Comentarios con formato (letra, tamaño, color, negrita, listas e imágenes).
// Se guardan como un árbol JSON validado, nunca como HTML: así no hay forma de inyectar scripts.
// Las imágenes son archivos subidos (attachments de tipo "note_image") y aquí solo se guarda su id.

export const NOTE_FONTS = ["Arial", "Georgia", "Verdana", "Courier New"] as const;
export const NOTE_COLORS = { Oscuro: "#20243a", Morado: "#573b94", Azul: "#174ea6", Verde: "#137344", Rojo: "#b42335", Café: "#8a5200" } as const;
export const NOTE_SIZES = ["13px", "16px", "20px", "26px"] as const;
export const NOTE_TAGS = ["div", "p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li", "span"] as const;
export const MAX_NOTE_IMAGES = 6;
export const MAX_NOTE_CHARS = 12_000;

type Tag = (typeof NOTE_TAGS)[number];
export type NoteNode = string | { image: string } | { tag: Tag; children: NoteNode[]; font?: string; size?: string; color?: string };
export type NoteDocument = NoteNode[];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const colorValues: readonly string[] = Object.values(NOTE_COLORS);
const has = (list: readonly string[], v: unknown): v is string => typeof v === "string" && list.includes(v);

export class InvalidNote extends Error {}

/** Valida y normaliza. `allowPending` acepta imágenes "pending:N" mientras se suben (solo en el navegador). */
export function validateNote(input: unknown, { allowPending = false } = {}): NoteDocument {
  let nodes = 0, chars = 0, images = 0;
  const fail = () => { throw new InvalidNote(`Revisa el comentario: máximo ${MAX_NOTE_CHARS.toLocaleString("es-MX")} caracteres y ${MAX_NOTE_IMAGES} imágenes.`); };
  function visit(value: unknown, depth: number): NoteNode {
    if (++nodes > 3000 || depth > 30) fail();
    if (typeof value === "string") {
      chars += value.length;
      if (chars > MAX_NOTE_CHARS) fail();
      return value;
    }
    if (!value || typeof value !== "object") return fail();
    const node = value as Record<string, unknown>;
    if ("image" in node) {
      const id = node.image;
      if (++images > MAX_NOTE_IMAGES || typeof id !== "string" || !(UUID.test(id) || (allowPending && /^pending:\d+$/.test(id)))) fail();
      return { image: id as string };
    }
    if (!has(NOTE_TAGS, node.tag) || !Array.isArray(node.children)) return fail();
    const out: NoteNode = { tag: node.tag as Tag, children: node.children.map((c) => visit(c, depth + 1)) };
    if (has(NOTE_FONTS, node.font)) out.font = node.font;
    if (has(NOTE_SIZES, node.size)) out.size = node.size;
    if (has(colorValues, node.color)) out.color = node.color;
    return out;
  }
  if (!Array.isArray(input)) fail();
  return (input as unknown[]).map((n) => visit(n, 0));
}

export function noteText(doc: NoteDocument): string {
  return doc.map((n) => {
    if (typeof n === "string") return n;
    if ("image" in n) return "[Imagen]";
    const text = noteText(n.children);
    return ["div", "p", "br", "li"].includes(n.tag) ? text + "\n" : text;
  }).join("").replace(/\n{3,}/g, "\n\n").trim();
}

export function noteImages(doc: NoteDocument): string[] {
  return doc.flatMap((n) => (typeof n === "string" ? [] : "image" in n ? [n.image] : noteImages(n.children)));
}

const escape = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** HTML seguro: solo etiquetas y estilos de las listas blancas de arriba. */
export function noteHtml(doc: NoteDocument, imageUrl: (id: string) => string): string {
  return doc.map((n) => {
    if (typeof n === "string") return escape(n);
    if ("image" in n) return UUID.test(n.image) || n.image.startsWith("pending:")
      ? `<img src="${escape(imageUrl(n.image))}" data-note-image="${escape(n.image)}" alt="Imagen del comentario" loading="lazy">` : "";
    if (n.tag === "br") return "<br>";
    const style = [n.font && `font-family:${n.font}`, n.size && `font-size:${n.size}`, n.color && `color:${n.color}`].filter(Boolean).join(";");
    return `<${n.tag}${style ? ` style="${style}"` : ""}>${noteHtml(n.children, imageUrl)}</${n.tag}>`;
  }).join("");
}

export function parseNote(raw: string | null | undefined): NoteDocument {
  if (!raw) return [];
  try { return validateNote(JSON.parse(raw)); } catch { return []; }
}

/** Convierte texto plano (comentarios antiguos) en un documento, una línea por bloque. */
export function noteFromText(text: string | null | undefined): string | null {
  if (!text?.trim()) return null;
  return JSON.stringify(text.split("\n").map((line) => (line ? { tag: "div", children: [line] } : { tag: "br", children: [] })));
}
