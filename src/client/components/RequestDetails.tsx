import { useState } from "react";
import { DEVICE_BRANDS, FUELS, LOCATOR_TYPES, mexicoDate, SERVICE_TYPES, STATUSES, type Status } from "@shared/domain";
import type { Attachment, Service, ServiceEvent, Unit } from "../lib/api";
import { COORDINATION_LABEL, dmy } from "../lib/labels";
import { ServiceFiles } from "./Attachments";
import { NoteView } from "./NoteEditor";
import { SheetSync } from "./SheetSync";

const value = (v: string | number | null | undefined) => String(v ?? "").trim() || "Por confirmar";
const yesNo = (v: boolean | null) => (v === null ? null : v ? "Sí" : "No");
export const requestDateOf = (s: Service) => mexicoDate(new Date(s.createdAt));

/** Mismo texto que el CRM original (request-message.ts) para copiar a WhatsApp. */
export function requestMessageGroups(s: Service, units: Unit[], showFuelAndColor = false) {
  const header = [`FOLIO: ${value(s.folio)}`, `SERVICIO: ${SERVICE_TYPES[s.serviceType].toUpperCase()}`, `DISPOSITIVO: ${LOCATOR_TYPES[s.locatorType].toUpperCase()}`, `Fecha solicitada: ${dmy(requestDateOf(s))}`];
  if (yesNo(s.panicButton)) header.push(`Botón de pánico: ${yesNo(s.panicButton)}`);
  if (yesNo(s.gasConversion)) header.push(`Conversión a gas: ${yesNo(s.gasConversion)}`);
  if (s.deviceBrand) header.push(`Dispositivo de Custom Lab: ${DEVICE_BRANDS[s.deviceBrand]}`);
  if (s.appointmentDate) header.push(`Cita Tracker: ${dmy(s.appointmentDate)}${s.appointmentTime ? ` · ${s.appointmentTime.slice(0, 5)}` : " · Horario por confirmar"}`);
  if (s.technician) header.push(`Técnico: ${s.technician}`);
  const vehicles = units.map((u, i) => {
    const v = [...(units.length > 1 ? [`UNIDAD: ${i + 1} de ${units.length}`] : []), `VIN: ${value(u.vin).toUpperCase()}`, `Marca: ${value(u.brand)}`,
      `Modelo y versión: ${value([u.model, u.version].filter(Boolean).join(" "))}`, `Año: ${value(u.year)}`, `Plazo: ${u.termMonths ? `${u.termMonths} meses` : "Por confirmar"}`];
    if (showFuelAndColor) v.push(`Combustible: ${FUELS[u.fuel]}`, `Color: ${value(u.color)}`);
    v.push(`Placas: ${u.plates.trim().toUpperCase() || "Sin placas"}`);
    return v;
  });
  const contact = [`Nombre del cliente: ${value(s.clientName)}`, `Contacto: ${value(s.dealerName)}`, `Teléfono: ${value(s.dealerPhone)}`, `Correo: ${value(s.dealerEmail)}`,
    `Nombre comercial: ${value(s.commercialName)}`, `Domicilio: ${value(s.agencyAddress)}`, `Municipio: ${value(s.municipality)}`, `Estado: ${value(s.state)}`];
  return [header, ...vehicles, contact];
}

export function RequestDetails({ service, units, attachments, showFuelAndColor = false, showSheetRow = false, showFiles = true }: {
  service: Service; units: Unit[]; attachments: Attachment[]; showFuelAndColor?: boolean; showSheetRow?: boolean; showFiles?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const groups = requestMessageGroups(service, units, showFuelAndColor);
  const message = groups.map((g) => g.join("\n")).join("\n\n");
  async function copy() {
    try { await navigator.clipboard.writeText(message); setCopied(true); setManual(false); setTimeout(() => setCopied(false), 2500); }
    catch { setManual(true); setCopied(false); }
  }
  return (
    <>
      <section className="share-request" aria-label="Resumen para WhatsApp">
        <div className="share-request-heading">
          <div><p>SOLICITUD DE CUSTOM LAB</p><h2>Resumen para WhatsApp</h2></div>
          <button type="button" onClick={() => void copy()} className="share-copy">{copied ? "✓ Copiado" : "Copiar resumen"}</button>
        </div>
        <div className="share-request-groups">{groups.map((group, i) => (
          <div className="share-request-group" key={i}>{group.map((line, j) => {
            const split = line.indexOf(":");
            return <p key={j}><strong>{line.slice(0, split + 1)}</strong> {line.slice(split + 1).trim()}</p>;
          })}</div>
        ))}</div>
        <p className="share-request-note" role="status">{copied ? "Resumen copiado. Ya puedes pegarlo en WhatsApp." : "Los datos sin capturar se indican como por confirmar."}</p>
        {manual && <label className="share-manual">Selecciona y copia el texto para pegarlo en WhatsApp<textarea readOnly value={message} onFocus={(e) => e.currentTarget.select()} rows={18} /></label>}
        {(service.notes || service.notesDoc) && <div className="share-request-note"><strong>Comentarios de Custom Lab</strong><NoteView raw={service.notesDoc} fallback={service.notes} /></div>}
        {showFiles && <>
          <ServiceFiles service={service} attachments={attachments} kind="request" />
          <ServiceFiles service={service} attachments={attachments} kind="order" />
          <ServiceFiles service={service} attachments={attachments} kind="evidence" />
        </>}
      </section>
      {showSheetRow && <SheetSync service={service} units={units} />}
    </>
  );
}

const TIMELINE_TITLE: Record<string, string> = {
  created: "Solicitud del servicio", updated: "Solicitud editada", coordinated: "Coordinación", coordination_updated: "Rectificación de coordinación",
  rescheduled: "Reagenda", in_progress: "Coordinación", cancelled: "Coordinación", paused: "Servicio pausado",
  resumed: "Servicio reactivado · Solicitado", reopened: "Folio reabierto · Solicitado", attachment_added: "Archivo agregado", attachment_removed: "Archivo eliminado",
};
const COORD_STATUS: Record<string, string> = { coordinated: "Coordinado", coordination_updated: "Coordinado", rescheduled: "Reagendado", in_progress: "En proceso", cancelled: "Cancelado" };
const dateFormatter = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" });
const shown = (v: unknown) => (typeof v === "string" && v.trim() ? v : "No registrado");

/** "Historial del servicio" con el formato de hilo del CRM original. */
export function ServiceTimeline({ service, events }: { service: Service; events: ServiceEvent[] }) {
  const last = events.at(-1)?.id;
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  let visit = 1;
  return (
    <section className="form-card service-timeline" aria-label="Historial del servicio">
      <h2>Historial del servicio</h2>
      <ol className="service-thread">
        {events.map((e) => {
          const d = (e.data ?? {}) as Record<string, unknown>;
          if (e.type === "reopened") visit++;
          const isResult = e.type === "result" || e.type === "result_corrected";
          const isCoordination = e.type in COORD_STATUS;
          const title = isResult
            ? `${e.type === "result_corrected" ? "Rectificación del resultado" : "Resultado"} · ${d.result === "no_realizado" ? "No realizado" : "Realizado"}`
            : TIMELINE_TITLE[e.type] ?? e.type;
          const kind = isResult ? "result" : isCoordination ? "coordination" : e.type === "created" ? "request" : e.type;
          const open = expanded[e.id] ?? e.id === last;
          return (
            <li key={e.id} className="service-thread-item" data-kind={kind}>
              <details open={open} onToggle={(ev) => { const v = ev.currentTarget.open; if (v !== open) setExpanded((p) => ({ ...p, [e.id]: v })); }}>
                <summary>
                  <strong>{title}{visit > 1 ? ` · Visita ${visit}` : ""}</strong>
                  <span>{shown(e.actorName)} · {dateFormatter.format(new Date(e.createdAt))} · Ciudad de México</span>
                </summary>
                <div className="service-thread-body">
                  {e.type === "created" && <><p>Folio {service.folio} · {SERVICE_TYPES[service.serviceType]}</p><p>Fecha de solicitud: {dmy(requestDateOf(service))}</p></>}
                  {(isCoordination || isResult) && (
                    <dl>
                      {isCoordination && <>
                        <div><dt>Cita</dt><dd>{d.appointmentDate ? dmy(String(d.appointmentDate)) : "Fecha no registrada"} · {typeof d.appointmentTime === "string" && d.appointmentTime ? d.appointmentTime.slice(0, 5) : "Hora no registrada"}</dd></div>
                        <div><dt>Técnico</dt><dd>{shown(d.technician)}</dd></div>
                        <div><dt>Estatus</dt><dd>{COORD_STATUS[e.type]}</dd></div>
                      </>}
                      {isResult && <div><dt>Resultado</dt><dd>{STATUSES[(d.result as Status) ?? "realizado"]}</dd></div>}
                    </dl>
                  )}
                  {isCoordination && typeof d.commentsDoc === "string" ? <NoteView raw={d.commentsDoc} />
                    : (isCoordination || isResult) && <p>{shown(d.comments)}</p>}
                  {typeof d.fileName === "string" && <p>{d.fileName}</p>}
                  {e.reason && <p>{e.reason}</p>}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Ficha de solo lectura que el CRM original mostraba a Consulta y ATC. */
export function ViewerDetails({ service }: { service: Service }) {
  return (
    <div className="viewer-details">
      <p><b>Folio Tracker:</b> {service.trackerFolio || "Sin asignar"}</p>
      <p><b>Técnico:</b> {service.technician || "Sin asignar"}</p>
      <p><b>Cita:</b> {service.appointmentDate ? dmy(service.appointmentDate) : "Sin fecha"} {service.appointmentTime || ""}</p>
      <p><b>Coordinación:</b> {COORDINATION_LABEL[service.status] || "Pendiente"}</p>
      <div><b>Comentarios de ATC:</b> {service.coordinationComments || service.coordinationDoc ? <NoteView raw={service.coordinationDoc} fallback={service.coordinationComments} /> : "Sin comentarios"}</div>
      <p><b>Dispositivo:</b> {LOCATOR_TYPES[service.locatorType]}</p>
      <p><b>Dispositivo de Custom Lab:</b> {service.deviceBrand ? DEVICE_BRANDS[service.deviceBrand] : "No"}</p>
      <p><b>Resultado:</b> {service.status === "realizado" || service.status === "no_realizado" ? STATUSES[service.status] : "Pendiente de resultado"}</p>
      <p><b>Comentarios del resultado:</b> {service.resultComments || "Sin comentarios"}</p>
    </div>
  );
}
