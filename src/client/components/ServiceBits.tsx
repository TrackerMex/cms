// Piezas de fila de servicio con el mismo markup y clases que el CRM original.
import { useEffect, useId, useRef, useState } from "react";
import { useLocation } from "wouter";
import { attentionLevel, attentionStart, formatDuration } from "@shared/attention";
import { isFinished, isScheduled, SERVICE_TYPES, type Role, type ServiceType, type Status } from "@shared/domain";
import type { ServiceSummary } from "../lib/api";
import { COORDINATION_LABEL, dmy, STATE, statusTimestamp } from "../lib/labels";

export function ServiceStatus({ service }: { service: Parameters<typeof statusTimestamp>[0] }) {
  const state = STATE[service.status];
  const stamp = statusTimestamp(service);
  return (
    <span className="service-status-block">
      <span className={`service-state status-${state.color}`}>{state.label}</span>
      {stamp && <small className="service-status-time" title="Hora de Ciudad de México"><span>{stamp.label}: </span> <time dateTime={stamp.dateTime}>{stamp.text}</time></small>}
    </span>
  );
}

export function ServiceStatusLegend() {
  return (
    <div className="service-status-legend" aria-label="Colores de estatus">
      <span><i className="blue" />Pausados</span><span><i className="purple" />En proceso</span><span><i className="yellow" />Coordinados</span>
      <span><i className="orange" />Reagendados</span><span><i className="green" />Terminados · Realizados</span>
      <span><i className="gray" />Pendientes · Solicitados</span><span><i className="red" />Terminados · No realizados</span>
    </div>
  );
}

export function ServiceTypeBadge({ type, createdBy }: { type: ServiceType; createdBy?: string | null }) {
  const color = type === "instalacion" ? "install" : type === "revision" ? "review" : "uninstall";
  return (
    <div className="service-type-block">
      <span className={`pill service-type-badge ${color}`}>{SERVICE_TYPES[type]}</span>
      {createdBy !== undefined && <small className="service-requester" title="Usuario que creó la solicitud">{createdBy || "Solicitud anterior"}</small>}
    </div>
  );
}

type Action = "coordinate" | "reschedule" | "pause" | "history" | "view" | "resume" | "result" | "edit";
const ACTION_LABELS: Record<Action, string> = {
  coordinate: "Coordinar servicio", reschedule: "Reagendar servicio", pause: "Pausar servicio", history: "Ver historial",
  view: "Ver servicio", resume: "Reactivar servicio", result: "Registrar resultado", edit: "Editar servicio",
};

export function ServiceActionButton({ action, folio, onClick }: { action: Action; folio: string; onClick: () => void }) {
  const label = ACTION_LABELS[action];
  return (
    <button type="button" className={`service-icon-action action-${action}`} title={label} aria-label={`${label} · Folio ${folio}`} onClick={onClick}>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {action === "result" ? <><path d="M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3" /><rect x="9" y="2" width="6" height="4" rx="1" /><path d="m8 13 3 3 5-6" /></>
          : action === "edit" ? <path d="m4 16 12-12a2 2 0 0 1 4 4L8 20l-5 1ZM14 6l4 4" />
          : action === "history" ? <><path d="M3 11a9 9 0 1 1 2.6 7M3 4v7h7" /><path d="M12 7v5l3 2" /></>
          : action === "view" ? <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>
          : action === "resume" ? <path d="m8 5 11 7-11 7Z" />
          : action === "pause" ? <path d="M8 5v14M16 5v14" />
          : <>
            <path d="M8 2v4m8-4v4M3 10h18" />
            <path d="M11 22H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5" />
            {action === "coordinate"
              ? <><path d="m15 20 5.5-5.5a1.4 1.4 0 0 0-2-2L13 18l-1 4 4-1M17 14l2 2" /><path d="M7 14h1m-1 4h1" /></>
              : <path d="M21.5 17a4.5 4.5 0 1 0 .3 3M22 13.5V17h-3.5" />}
          </>}
      </svg>
    </button>
  );
}

export function CoordinationDetailsButton({ service }: { service: ServiceSummary }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" className="service-icon-action action-view-coordination" title="Ver coordinación" onClick={() => dialog.current?.showModal()}
        aria-haspopup="dialog" aria-label={`Ver coordinación del servicio ${service.folio}`}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M8 2v4m8-4v4M3 10h18M6 16s2-3 6-3 6 3 6 3-2 3-6 3-6-3-6-3Z" /><circle cx="12" cy="16" r="1" /></svg>
      </button>
      <dialog ref={dialog} className="coordination-dialog" aria-labelledby={titleId} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
        <div className="coordination-dialog-heading">
          <div><h2 id={titleId}>Coordinación del servicio</h2><p>Folio {service.folio}</p></div>
          <button type="button" autoFocus aria-label="Cerrar coordinación" onClick={() => dialog.current?.close()}>×</button>
        </div>
        <p className="coordination-dialog-intro">Información registrada por el equipo de coordinación.</p>
        <dl>
          <div><dt>Técnico asignado</dt><dd>{service.technician || "Por asignar"}</dd></div>
          <div><dt>Fecha del servicio</dt><dd>{dmy(service.appointmentDate) || "Por confirmar"}</dd></div>
          <div><dt>Horario del servicio</dt><dd>{service.appointmentTime || "Por confirmar"}{service.appointmentTime ? " · Hora de Ciudad de México" : ""}</dd></div>
          <div><dt>Folio Tracker</dt><dd>{service.trackerFolio || "Por asignar"}</dd></div>
          <div><dt>Estatus de coordinación</dt><dd>{COORDINATION_LABEL[service.status] || "Pendiente de coordinación"}</dd></div>
          <div className="coordination-comments"><dt>Comentarios de coordinación</dt><dd>{service.coordinationComments || "Sin comentarios"}</dd></div>
        </dl>
        <button type="button" className="secondary" onClick={() => dialog.current?.close()}>Cerrar</button>
      </dialog>
    </>
  );
}

export function DeleteServiceButton({ folio, busy, onDelete }: { folio: string; busy: boolean; onDelete: () => void }) {
  return (
    <button type="button" className="delete-service" disabled={busy} onClick={onDelete} aria-label={`Eliminar permanentemente servicio ${folio}`} title={`Eliminar servicio ${folio}`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6m4-6v6" /></svg>
    </button>
  );
}

const fileIcon = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6M12 11v7m-3-3 3 3 3-3" /></svg>;

/** Descarga de la orden de servicio: solo cuando el servicio terminó (igual que antes). */
export function DownloadServiceOrder({ service }: { service: ServiceSummary }) {
  const files = service.orders;
  if (!isFinished(service.status) || !files.length) return null;
  const url = (id: string) => `/api/attachments/${id}/content?download=1`;
  if (files.length === 1) return <a className="download-service-order" href={url(files[0]!.id)} download={files[0]!.name} title={`Descargar ${files[0]!.name}`} aria-label={`Descargar orden de servicio del folio ${service.folio}`}>{fileIcon}</a>;
  return (
    <details className="download-orders-menu">
      <summary className="download-service-order" title={`Descargar ${files.length} documentos`} aria-label={`Documentos del servicio ${service.folio}: ${files.length} archivos`}>{fileIcon}<span>{files.length}</span></summary>
      <ul>{files.map((f) => <li key={f.id}><a href={url(f.id)} download={f.name}>{f.name}</a></li>)}</ul>
    </details>
  );
}

export type RowMode = "tracker" | "results" | "requester" | "viewer";
export const rowModeOf = (role: Role): RowMode => (role === "custom_lab" ? "requester" : role === "results" ? "results" : role === "tracker" ? "tracker" : "viewer");

/** A qué pantalla lleva "abrir" según el rol y el estatus (misma lógica que el CRM original). */
export function openPath(mode: RowMode, s: { id: number; status: Status }) {
  const finished = isFinished(s.status);
  if (mode === "results") return `/servicios/${s.id}/resultado`;
  if (mode === "viewer" || finished) return `/servicios/${s.id}?ver=1`;
  if (mode === "tracker") return s.status === "pausado" ? `/servicios/${s.id}` : `/servicios/${s.id}/coordinar`;
  return `/servicios/${s.id}/editar`;
}

export function ServiceRowActions({ service, mode, onDelete, deleting = false }: {
  service: ServiceSummary; mode: RowMode; onDelete?: () => void; deleting?: boolean;
}) {
  const [, navigate] = useLocation();
  const finished = isFinished(service.status);
  const paused = service.status === "pausado";
  const requester = mode === "requester";
  const tracker = mode === "tracker";
  const canManage = !finished && (requester || tracker);
  const manageAction: Action = canManage ? (paused ? "resume" : "pause") : "history";
  let openAction: Action = "view";
  if (!finished) {
    if (requester) openAction = "edit";
    if (mode === "results" && isScheduled(service.status)) openAction = "result";
    if (tracker) openAction = "coordinate";
  }
  return (
    <div className={`service-row-actions ${requester || onDelete ? "four-slots" : ""}`} role="group" aria-label={`Acciones del folio ${service.folio}`}>
      <div className="service-action-slot">
        <ServiceActionButton action={manageAction} folio={service.folio} onClick={() => navigate(`/servicios/${service.id}`)} />
      </div>
      <div className="service-action-slot">
        {(!tracker || !paused || finished) && <ServiceActionButton action={openAction} folio={service.folio} onClick={() => navigate(openPath(mode, service))} />}
      </div>
      {requester && <div className="service-action-slot"><CoordinationDetailsButton service={service} /></div>}
      <div className="service-action-slot">
        {tracker && !finished
          ? isScheduled(service.status) && <ServiceActionButton action="reschedule" folio={service.folio} onClick={() => navigate(`/servicios/${service.id}/coordinar?modo=reagendar`)} />
          : <DownloadServiceOrder service={service} />}
      </div>
      {onDelete && <div className="service-action-slot"><DeleteServiceButton folio={service.folio} busy={deleting} onDelete={onDelete} /></div>}
    </div>
  );
}

const START_LABEL = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true,
});

/** Campana "Tiempo sin atender" de las solicitudes pendientes. */
export function AttentionBell({ service, now }: { service: { status: Status; pendingSince: string }; now: number }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const description = useId();
  const active = service.status === "pendiente";
  useEffect(() => {
    if (!open || !active) return;
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, active]);
  if (!active) return null;
  const startsAt = attentionStart(new Date(service.pendingSince).getTime());
  const { minutes, threshold, tone } = attentionLevel(startsAt, now);
  return (
    <span className="attention-bell-wrap" ref={root}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={() => { if (!root.current?.contains(document.activeElement)) setOpen(false); }}>
      <button type="button" className={`attention-bell attention-${tone}`} aria-label="Tiempo sin atender" aria-describedby={open ? description : undefined}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4M12 2V1" /></svg>
      </button>
      {open && (
        <span id={description} className="attention-tooltip" role="tooltip">
          <span>Tiempo sin atender</span>
          {now < startsAt ? <strong>Comienza el {START_LABEL.format(startsAt)}</strong> : <strong>{formatDuration(minutes)}</strong>}
          {threshold === 120 && <span className="attention-exceeded">Plazo de 2 horas excedido</span>}
        </span>
      )}
    </span>
  );
}

export function useNow(interval: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), interval); return () => clearInterval(id); }, [interval]);
  return now;
}
