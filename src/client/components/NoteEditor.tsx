import { useId, useImperativeHandle, useRef, useState, type ClipboardEvent, type Ref } from "react";
import {
  MAX_NOTE_IMAGES, NOTE_COLORS, NOTE_FONTS, NOTE_SIZES, NOTE_TAGS, noteHtml, noteText, parseNote, validateNote,
  type NoteDocument, type NoteNode,
} from "@shared/note";
import { uploadAttachment } from "../lib/upload";

const imageUrl = (id: string) => `/api/attachments/${id}/content`;

/** Muestra un comentario guardado (HTML generado desde el árbol validado, nunca HTML del usuario). */
export function NoteView({ raw, fallback }: { raw: string | null; fallback?: string | null }) {
  const doc = parseNote(raw);
  if (!doc.length) return fallback ? <p style={{ whiteSpace: "pre-line" }}>{fallback}</p> : null;
  return <div className="note-body" dangerouslySetInnerHTML={{ __html: noteHtml(doc, imageUrl) }} />;
}

export type NoteEditorHandle = {
  /** Devuelve el comentario validado; lanza un error si aún hay imágenes subiéndose. */
  read: () => NoteDocument;
  isEmpty: () => boolean;
};

function readNode(node: Node): NoteDocument {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ? [node.textContent] : [];
  if (!(node instanceof HTMLElement)) return [];
  if (node instanceof HTMLImageElement) return node.dataset.noteImage ? [{ image: node.dataset.noteImage }] : [];
  const children = Array.from(node.childNodes).flatMap(readNode);
  const tag = node.tagName.toLowerCase();
  if (tag !== "font" && !(NOTE_TAGS as readonly string[]).includes(tag)) return children;
  const font = (node.getAttribute("face") ?? node.style.fontFamily).replace(/['"]/g, "");
  const size = NOTE_SIZES[Number(node.getAttribute("size")) - 2] ?? node.style.fontSize;
  const raw = node.getAttribute("color") ?? node.style.color;
  const rgb = raw.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  const color = rgb ? `#${rgb.slice(1).map((p) => Number(p).toString(16).padStart(2, "0")).join("")}` : raw.toLowerCase();
  return [{ tag: tag === "font" ? "span" : tag, font, size, color, children } as NoteNode];
}

type Props = {
  /** Servicio al que se suben las imágenes; null = aún no existe (no se permiten imágenes). */
  serviceId: number | null;
  initial: string | null;
  label: string;
  required?: boolean;
  ref?: Ref<NoteEditorHandle>;
};

/**
 * Editor de comentarios con letra, tamaño, color, negritas, listas e imágenes.
 * Las imágenes se comprimen a WebP (máx. 1600 px) y se suben a R2 en cuanto se agregan;
 * en la base de datos solo queda su identificador.
 */
export function NoteEditor({ serviceId, initial, label, required, ref }: Props) {
  const [html] = useState(() => ({ __html: noteHtml(parseNote(initial), imageUrl) }));
  const id = useId();
  const editor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const selection = useRef<Range | null>(null);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");
  const counter = useRef(0);

  useImperativeHandle(ref, () => ({
    read() {
      const el = editor.current;
      if (!el) return [];
      if (el.querySelector('img[data-note-image^="pending:"]')) throw new Error("Espera a que terminen de subir las imágenes del comentario.");
      return validateNote(Array.from(el.childNodes).flatMap(readNode));
    },
    isEmpty() {
      const el = editor.current;
      return !el || (!el.querySelector("img") && !noteText(Array.from(el.childNodes).flatMap(readNode)).trim());
    },
  }), []);

  function remember() {
    const active = window.getSelection();
    if (active?.rangeCount && editor.current?.contains(active.getRangeAt(0).commonAncestorContainer)) selection.current = active.getRangeAt(0).cloneRange();
  }
  function restore() {
    const el = editor.current, active = window.getSelection();
    if (!el || !active) return;
    el.focus();
    let range = selection.current;
    if (!range || !el.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    active.removeAllRanges();
    active.addRange(range);
  }
  function format(command: string, value?: string) {
    restore();
    document.execCommand(command, false, value);
    remember();
  }

  async function addImages(files: File[]) {
    const el = editor.current;
    if (!el || !files.length) return;
    setError("");
    if (serviceId === null) { setError("Guarda la solicitud primero; después podrás agregar imágenes al comentario."); return; }
    const images = files.filter((f) => f.type.startsWith("image/") || /\.(hei[cf])$/i.test(f.name));
    if (images.length !== files.length) { setError("Solo se pueden agregar imágenes."); return; }
    if (el.querySelectorAll("img").length + images.length > MAX_NOTE_IMAGES) { setError(`Puedes agregar hasta ${MAX_NOTE_IMAGES} imágenes por comentario.`); return; }

    const placeholders = images.map((file) => {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(file);
      img.alt = "Imagen del comentario";
      img.dataset.noteImage = `pending:${++counter.current}`;
      img.style.opacity = "0.5";
      return img;
    });
    const wrapper = document.createElement("div");
    placeholders.forEach((img) => wrapper.append(img, document.createElement("br")));
    format("insertHTML", wrapper.innerHTML);

    setUploading((n) => n + images.length);
    await Promise.all(images.map(async (file, i) => {
      const key = placeholders[i]!.dataset.noteImage!;
      const node = () => el.querySelector<HTMLImageElement>(`img[data-note-image="${key}"]`);
      try {
        const { id: attachmentId } = await uploadAttachment(serviceId, "note_image", file);
        const img = node();
        if (img) { img.dataset.noteImage = attachmentId; img.src = imageUrl(attachmentId); img.style.opacity = ""; }
      } catch (e) {
        node()?.remove();
        setError(e instanceof Error ? e.message : "No se pudo subir la imagen.");
      } finally {
        URL.revokeObjectURL(placeholders[i]!.src);
        setUploading((n) => n - 1);
      }
    }));
  }

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    remember();
    const files = Array.from(event.clipboardData.files);
    if (files.length) void addImages(files);
    else format("insertText", event.clipboardData.getData("text/plain"));
  }

  return (
    <div className="field wide coordination-note-field">
      <span id={id}>{label}{required && " *"}</span>
      <div className="coordination-editor request-comment-editor">
        <div className="coordination-toolbar" role="group" aria-label="Formato del comentario">
          <Select label="Letra" options={NOTE_FONTS.map((f) => [f, f])} onPick={(v) => format("fontName", v)} />
          <Select label="Tamaño" options={NOTE_SIZES.map((s, i) => [String(i + 2), s.replace("px", "")])} onPick={(v) => format("fontSize", v)} />
          <Select label="Color" options={Object.entries(NOTE_COLORS).map(([name, hex]) => [hex, name])} onPick={(v) => format("foreColor", v)} />
          <div className="coordination-format-buttons">
            {([["bold", "Negrita", "B"], ["italic", "Cursiva", "𝑰"], ["underline", "Subrayado", "U"], ["insertUnorderedList", "Lista con viñetas", "☷"], ["insertOrderedList", "Lista numerada", "1."]] as const)
              .map(([cmd, title, sym]) => (
                <button key={cmd} type="button" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={() => format(cmd)}>{sym}</button>
              ))}
          </div>
          <button type="button" className="coordination-add-image" disabled={serviceId === null} title={serviceId === null ? "Disponible después de guardar" : undefined}
            onMouseDown={(e) => e.preventDefault()} onClick={() => { remember(); fileInput.current?.click(); }}>＋ Imagen</button>
          <input ref={fileInput} type="file" hidden multiple accept="image/*,.heic,.heif"
            onChange={(e) => { void addImages(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }} />
        </div>
        <div ref={editor} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-labelledby={id}
          aria-describedby={`${id}-help`} className="coordination-note-body"
          onMouseUp={remember} onKeyUp={remember} onBlur={remember} onPaste={paste}
          onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); void addImages(Array.from(e.dataTransfer.files)); } }}
          dangerouslySetInnerHTML={html} />
      </div>
      <small id={`${id}-help`}>
        {serviceId === null ? "Podrás pegar o agregar imágenes después de guardar la solicitud." : `Pega o agrega hasta ${MAX_NOTE_IMAGES} imágenes; se optimizan automáticamente. Los cambios se guardan con el formulario.`}
      </small>
      {uploading > 0 && <p role="status">Subiendo {uploading} imagen{uploading > 1 ? "es" : ""}…</p>}
      {error && <p className="report-error" role="alert">{error}</p>}
    </div>
  );
}

function Select({ label, options, onPick }: { label: string; options: [string, string][]; onPick: (value: string) => void }) {
  return (
    <select aria-label={label} defaultValue=""
      onChange={(e) => { if (e.target.value) onPick(e.target.value); e.target.value = ""; }}>
      <option value="" disabled>{label}</option>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
}
