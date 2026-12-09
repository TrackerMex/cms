import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  ALLOWED_MIME, can, categoryOf, formatBytes, formatDateTime, KIND_CATEGORIES, MAX_ATTACHMENTS_PER_SERVICE, type AttachmentKind,
} from "@shared/domain";
import { api, type Attachment, type Service } from "../lib/api";
import { actorOf, useUser } from "../lib/session";
import { createUploadQueue, uploadAttachment, type UploadProgress } from "../lib/upload";

const enqueue = createUploadQueue(); // compartida: 3 fotos/PDF a la vez, 1 video a la vez

type ListedKind = Exclude<AttachmentKind, "note_image">;
const TITLES: Record<ListedKind, string> = {
  order: "Documentos del servicio (orden de servicio)",
  request: "Documentos de la solicitud",
  evidence: "Evidencia del servicio (fotos y videos)",
};
const HELP: Record<ListedKind, string> = {
  order: "PDF, fotos o escaneos de la orden. Puedes seleccionar varios a la vez; se optimizan antes de subir y se agregan a los existentes.",
  request: "PDF o fotos de la solicitud (factura, INE, etc.). Se optimizan automáticamente antes de subir.",
  evidence: "Fotos y videos del servicio. Se comprimen en tu equipo antes de subir, sin perder resolución visible.",
};
const STAGE: Record<UploadProgress["stage"], string> = { optimizing: "Optimizando", uploading: "Subiendo", verifying: "Verificando" };
type Job = { id: number; name: string; progress: UploadProgress; error?: string; result?: string };

/** Lista de archivos de un tipo con el estilo "order-file" del CRM original; con `editable` permite subir y borrar. */
export function ServiceFiles({ service, attachments, kind, editable = false, onBusy }: {
  service: Service; attachments: Attachment[]; kind: ListedKind; editable?: boolean; onBusy?: (busy: boolean) => void;
}) {
  const user = useUser();
  const actor = actorOf(user);
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const canUpload = editable && can.uploadAttachment(actor, kind, service.status);
  const canView = can.viewAttachment(actor, kind, service.status);
  const files = attachments.filter((a) => a.kind === kind);
  const current = files.filter((f) => f.cycle === service.cycle);
  const previous = files.filter((f) => f.cycle !== service.cycle);
  const accept = Object.keys(ALLOWED_MIME).filter((m) => KIND_CATEGORIES[kind].includes(ALLOWED_MIME[m]!)).join(",");
  const busy = jobs.some((j) => !j.error && !j.result);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["service", service.id] });
  const remove = useMutation({ mutationFn: (id: string) => api(`/attachments/${id}`, { method: "DELETE" }), onSuccess: () => { setConfirm(null); void refresh(); } });

  function upload(list: File[]) {
    if (!list.length) return;
    if (list.length + attachments.length > MAX_ATTACHMENTS_PER_SERVICE) {
      setJobs((all) => [...all, { id: Date.now(), name: "", progress: { stage: "optimizing", fraction: 0 }, error: `Se permiten hasta ${MAX_ATTACHMENTS_PER_SERVICE} archivos por servicio.` }]);
      return;
    }
    const update = (id: number, patch: Partial<Job>) => setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...patch } : j)));
    onBusy?.(true);
    let pending = list.length;
    list.forEach((file, i) => {
      const job: Job = { id: Date.now() + i, name: file.name, progress: { stage: "optimizing", fraction: 0 } };
      setJobs((all) => [...all, job]);
      enqueue(file, async () => {
        try {
          const r = await uploadAttachment(service.id, kind, file, (progress) => update(job.id, { progress }));
          const pct = Math.round((r.saved / r.originalSize) * 100);
          update(job.id, { result: pct > 0 ? `Guardado · ${formatBytes(r.originalSize)} → ${formatBytes(r.finalSize)} (−${pct} %)` : `Guardado · ${formatBytes(r.finalSize)}` });
          setTimeout(() => setJobs((all) => all.filter((j) => j.id !== job.id)), 6000);
        } catch (error) {
          update(job.id, { error: error instanceof Error ? error.message : "No se pudo guardar." });
        }
        if (--pending === 0) onBusy?.(false);
        void refresh();
      });
    });
  }

  if (!canUpload && !files.length) return null;
  return (
    <div className="order-file">
      <strong>{TITLES[kind]}</strong>
      {!canView && current.length > 0 ? (
        <p>{current.length} documento{current.length > 1 ? "s" : ""} cargado{current.length > 1 ? "s" : ""}. Podrás consultarlos y descargarlos cuando el servicio termine.</p>
      ) : current.length ? (
        <FileGrid files={current} onRemove={canUpload ? setConfirm : undefined} />
      ) : <p>Sin archivos adjuntos</p>}
      {confirm && (
        <div>¿Borrar este archivo?{" "}
          <button type="button" className="secondary" disabled={remove.isPending} onClick={() => remove.mutate(confirm)}>Sí, borrar</button>{" "}
          <button type="button" className="secondary" disabled={remove.isPending} onClick={() => setConfirm(null)}>Cancelar</button>
        </div>
      )}
      {remove.error && <p className="report-error" role="alert">{remove.error.message}</p>}
      {jobs.map((j) => (
        <div key={j.id} className={`v2-upload-job ${j.error ? "error" : ""}`} role="status">
          {j.name && <b>{j.name} · </b>}{j.error ?? j.result ?? `${STAGE[j.progress.stage]} ${Math.round(j.progress.fraction * 100)} %`}
          {!j.error && !j.result && <progress max={1} value={j.progress.fraction} />}
        </div>
      ))}
      {canUpload && (
        <>
          <p className="order-help">{HELP[kind]}</p>
          <input hidden multiple ref={input} type="file" accept={accept} aria-label={`Seleccionar archivos: ${TITLES[kind]}`}
            onChange={(e) => { upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <button type="button" className="primary" disabled={files.length >= MAX_ATTACHMENTS_PER_SERVICE} onClick={() => input.current?.click()}>
            {busy ? "Procesando…" : kind === "evidence" ? "Subir fotos o videos" : "Subir documentos"}
          </button>
          <p>{current.length} archivo{current.length === 1 ? "" : "s"} en esta visita</p>
        </>
      )}
      {canView && previous.length > 0 && (
        <details><summary>Visitas anteriores ({previous.length})</summary><FileGrid files={previous} /></details>
      )}
    </div>
  );
}

function FileGrid({ files, onRemove }: { files: Attachment[]; onRemove?: (id: string) => void }) {
  return (
    <ul className="v2-files">
      {files.map((f) => {
        const url = `/api/attachments/${f.id}/content`;
        const category = categoryOf(f.mimeType);
        const saved = f.originalSize > f.size ? Math.round((1 - f.size / f.originalSize) * 100) : 0;
        return (
          <li key={f.id}>
            <a className="thumb" href={url} target="_blank" rel="noopener noreferrer">
              {f.hasThumb ? <img src={`/api/attachments/${f.id}/thumb`} alt="" loading="lazy" decoding="async" />
                : category === "image" && !/hei[cf]/.test(f.mimeType) ? <img src={url} alt="" loading="lazy" decoding="async" />
                : category === "video" ? "▶ VIDEO" : category === "pdf" ? "📄 PDF" : "IMG"}
            </a>
            <div>
              <a className="name" href={url} target="_blank" rel="noopener noreferrer">{f.fileName}</a>
              <small>{formatBytes(f.size)}{saved > 0 && <span className="saved"> · ahorró {saved} %</span>}</small>
              <small>{f.uploaderName ?? "—"} · {formatDateTime(f.createdAt)}</small>
              <span className="actions">
                <a href={`${url}?download=1`}>Descargar</a>
                {onRemove && <button type="button" onClick={() => onRemove(f.id)}>Borrar</button>}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
