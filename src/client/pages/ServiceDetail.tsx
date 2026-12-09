import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Redirect, useLocation, useParams, useSearch } from "wouter";
import { can, isFinished, isScheduled } from "@shared/domain";
import { ServiceFiles } from "../components/Attachments";
import { NoteEditor, NoteView, type NoteEditorHandle } from "../components/NoteEditor";
import { RequestDetails, ServiceTimeline, ViewerDetails } from "../components/RequestDetails";
import { openPath, rowModeOf, ServiceStatus } from "../components/ServiceBits";
import { api, type Service, type ServiceDetail } from "../lib/api";
import { mxStamp } from "../lib/labels";
import { actorOf, useUser } from "../lib/session";

type View = "manage" | "coordinate" | "result" | "open";

/** Pantallas de un servicio: coordinar (ATC), resultado (Campos), pausa e historial / ver servicio. */
export default function ServiceDetailPage({ view }: { view: View }) {
  const id = Number(useParams<{ id: string }>().id);
  const user = useUser();
  const { data, error, isPending } = useQuery({ queryKey: ["service", id], queryFn: () => api<ServiceDetail>(`/services/${id}`), refetchInterval: 30_000 });
  if (isPending) return <section className="form-wrap coordination-wrap"><p className="report-loading" role="status">Cargando servicio…</p></section>;
  if (error) return <section className="form-wrap coordination-wrap"><div className="form-error"><strong>No se pudo abrir el servicio</strong><p>{error.message}</p></div></section>;
  if (view === "open") return <Redirect to={openPath(rowModeOf(user.role), data.service)} replace />;
  if (view === "coordinate") return <Coordinate key={data.service.id} detail={data} />;
  if (view === "result") return <Result key={data.service.id} detail={data} />;
  return <Lifecycle key={data.service.id} detail={data} />;
}

function useServiceAction(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api<{ service: Service }>(`/services/${id}/${path}`, { method: "POST", body }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["service", id] });
      void queryClient.invalidateQueries({ queryKey: ["services"] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });
}

// ---------- Coordinar / reagendar (ATC Tracker) ----------

type CoordStatus = "En proceso" | "Coordinado" | "Cancelado" | "Reagendado";
const ACTION: Record<CoordStatus, string> = { "En proceso": "en_proceso", Coordinado: "coordinar", Cancelado: "cancelado", Reagendado: "reagendar" };

function Coordinate({ detail }: { detail: ServiceDetail }) {
  const { service: s, units, events, attachments } = detail;
  const user = useUser();
  const actor = actorOf(user);
  const [, navigate] = useLocation();
  const reschedule = new URLSearchParams(useSearch()).get("modo") === "reagendar" && can.reschedule(actor, s.status);
  const [coordStatus, setCoordStatus] = useState<CoordStatus>(reschedule ? "Reagendado"
    : s.status === "en_proceso" ? "En proceso" : s.status === "cancelado" ? "Cancelado" : "Coordinado");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const notes = useRef<NoteEditorHandle>(null);
  const technicians = useQuery({ queryKey: ["technicians"], queryFn: () => api<{ technicians: string[] }>("/services/technicians"), staleTime: 300_000 });
  const action = useServiceAction(s.id);
  const back = () => navigate("/");
  const noSchedule = coordStatus === "En proceso" || coordStatus === "Cancelado";
  const lastEvent = events.at(-1);
  const coordinationEvents = events.filter((e) => ["coordinated", "coordination_updated", "rescheduled", "in_progress", "cancelled"].includes(e.type)).reverse();

  if (!can.coordinate(actor, s.status)) {
    return <Redirect to={isFinished(s.status) ? `/servicios/${s.id}?ver=1` : `/servicios/${s.id}`} replace />;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    let commentsDoc;
    try { commentsDoc = notes.current?.read() ?? []; } catch (e) { return setError(e instanceof Error ? e.message : "Revisa el comentario."); }
    if (coordStatus === "Cancelado" && notes.current?.isEmpty()) return setError("Indica en comentarios el motivo de la cancelación.");
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const body = { action: ACTION[coordStatus], version: s.version, trackerFolio: get("trackerFolio"), commentsDoc,
      ...(noSchedule ? {} : { technician: get("technician"), appointmentDate: get("appointmentDate"), appointmentTime: get("appointmentTime").slice(0, 5) }) };
    setError("");
    action.mutate({ path: "coordinate", body }, {
      onSuccess: () => navigate("/"),
      onError: (e) => { setError(e.message); window.scrollTo({ top: 0, behavior: "smooth" }); },
    });
  }

  return (
    <section className="form-wrap coordination-wrap">
      {error && <div className="form-error"><strong>No se pudo guardar la coordinación</strong><p>{error}</p><button onClick={() => setError("")}>×</button></div>}
      <div className="form-intro">
        <div>
          <button className="back" onClick={back}>← Volver</button>
          <p>{coordStatus === "Reagendado" ? "Reagenda la cita" : isScheduled(s.status) ? "Corrige los datos de la cita" : "Completa la coordinación"} del folio {s.folio}.</p>
          <button type="button" className="secondary" onClick={() => navigate(`/servicios/${s.id}`)}>Ver historial</button>
        </div>
        <span className="role-badge">Tracker México GPS</span>
      </div>
      <RequestDetails service={s} units={units} attachments={attachments} showFuelAndColor showSheetRow={can.syncSheet(actor)} />
      {s.status === "pendiente" && lastEvent?.type === "reopened" && (
        <section className="form-card"><h3>Motivo de reapertura</h3><p>{lastEvent.reason}</p></section>
      )}
      <form onSubmit={submit}>
        <section className="form-card"><div className="section-title"><span>01</span><div><h3>Datos de coordinación</h3><p>Cita y asignación del técnico</p></div></div><div className="form-grid">
          <label className="field"><span>Folio Tracker</span><input name="trackerFolio" defaultValue={s.trackerFolio ?? ""} placeholder="Ej. TRK-2026-001" required /></label>
          <label className="field"><span>Técnico</span><div className="technician-field">
            <input key={coordStatus + "technician"} disabled={noSchedule} id="technician" name="technician" list="technicians" defaultValue={noSchedule ? "" : s.technician ?? ""} placeholder="Selecciona o escribe un nombre" required />
            <button type="button" disabled={noSchedule} title="Agregar nuevo técnico" aria-label="Agregar nuevo técnico" onClick={() => document.getElementById("technician")?.focus()}>✎</button>
            <datalist id="technicians">{(technicians.data?.technicians ?? []).map((t) => <option key={t} value={t} />)}</datalist>
          </div></label>
          <label className="field"><span>Fecha de cita</span><input key={coordStatus + "date"} disabled={noSchedule} name="appointmentDate" type="date" defaultValue={noSchedule ? "" : s.appointmentDate ?? ""} required /></label>
          <label className="field"><span>Horario de cita</span><input key={coordStatus + "time"} disabled={noSchedule} name="appointmentTime" type="time" defaultValue={noSchedule ? "" : s.appointmentTime?.slice(0, 5) ?? ""} required /></label>
          {coordStatus === "Reagendado" ? (
            <p className="coordination-pending-note">Cambia la fecha o la hora acordada para registrar el reagendamiento.</p>
          ) : (
            <label className="field"><span>Estatus de coordinación</span>
              <select name="coordinationStatus" value={coordStatus} onChange={(e) => setCoordStatus(e.target.value as CoordStatus)} required>
                <option>En proceso</option><option>Coordinado</option><option>Cancelado</option>
              </select>
            </label>
          )}
          {coordStatus === "En proceso" && <p className="coordination-pending-note">Cliente contactado, en espera de respuesta. El técnico, la fecha y el horario se asignarán al coordinar el servicio.</p>}
          {coordStatus === "Cancelado" && <p className="coordination-pending-note">El servicio quedará cancelado. Escribe el motivo en los comentarios.</p>}
          <div className="field wide">
            <NoteEditor ref={notes} serviceId={s.id} initial={s.coordinationDoc} label="Comentarios" required={coordStatus === "Cancelado"} />
            <details className="coord-note-history">
              <summary>Historial de coordinación</summary>
              {!coordinationEvents.length && <p>Aún no hay registros en el historial.</p>}
              {coordinationEvents.map((e) => {
                const d = (e.data ?? {}) as Record<string, unknown>;
                return (
                  <article key={e.id}>
                    <div className="coord-note-meta"><strong>{{ coordinated: "Coordinado", coordination_updated: "Coordinado", rescheduled: "Reagendado", in_progress: "En proceso", cancelled: "Cancelado" }[e.type]}</strong>
                      <time>{mxStamp(e.createdAt)?.text}</time></div>
                    {typeof d.commentsDoc === "string" ? <NoteView raw={d.commentsDoc} /> : <p>{typeof d.comments === "string" && d.comments ? d.comments : "Sin comentario"}</p>}
                  </article>
                );
              })}
            </details>
          </div>
        </div></section>
        <ServiceFiles service={s} attachments={attachments} kind="evidence" editable onBusy={setBusy} />
        <div className="form-actions">
          <button type="button" className="secondary" onClick={back}>Cancelar</button>
          <button type="submit" className="primary" disabled={action.isPending || busy}>{action.isPending ? "Guardando…" : coordStatus === "Reagendado" ? "Guardar reagenda →" : "Guardar coordinación →"}</button>
        </div>
      </form>
    </section>
  );
}

// ---------- Resultado (Campos / responsable de resultados) ----------

function Result({ detail }: { detail: ServiceDetail }) {
  const { service: s, units, events, attachments } = detail;
  const user = useUser();
  const actor = actorOf(user);
  const [, navigate] = useLocation();
  const [rectifying, setRectifying] = useState(false);
  const [status, setStatus] = useState(isFinished(s.status) ? s.status : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const action = useServiceAction(s.id);
  const back = () => navigate("/");
  const finished = isFinished(s.status);

  if (user.role !== "results") return <Redirect to={openPath(rowModeOf(user.role), s)} replace />;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comments = String(new FormData(event.currentTarget).get("comments") ?? "").trim();
    setError("");
    action.mutate({ path: "result", body: { version: s.version, result: status, comments } }, {
      onSuccess: () => navigate("/servicios"),
      onError: (e) => setError(e.message),
    });
  }

  return (
    <section className="form-wrap coordination-wrap">
      <div className="form-intro"><button className="back" onClick={back}>← Volver</button><h2>Ver servicio · {s.folio}</h2><span className="role-badge">Responsable de resultados</span></div>
      <RequestDetails service={s} units={units} attachments={attachments} showFuelAndColor showSheetRow={can.syncSheet(actor)} showFiles={false} />
      <ServiceFiles service={s} attachments={attachments} kind="request" />
      {can.reopen(actor, s.status) && (
        <section className="form-card"><h3>¿El servicio requiere otra visita?</h3><p>Reabre el folio para que ATC coordine una nueva cita.</p>
          <button type="button" className="lifecycle-button" onClick={() => navigate(`/servicios/${s.id}?ver=1&reabrir=1`)}>Reabrir folio</button></section>
      )}
      <ServiceTimeline service={s} events={events} />
      {!can.recordResult(actor, s.status) ? (
        <section className="form-card"><h3>Resultado aún no disponible</h3><p className="lifecycle-explanation">ATC Tracker debe asignar al técnico y confirmar la cita para que el servicio esté Coordinado. Mientras tanto, puedes consultar la información.</p>
          <ServiceFiles service={s} attachments={attachments} kind="order" /><ServiceFiles service={s} attachments={attachments} kind="evidence" /></section>
      ) : finished && !rectifying ? (
        <section className="form-card">
          <button type="button" className="secondary" onClick={() => setRectifying(true)}>Rectificar resultado</button>
          <ServiceFiles service={s} attachments={attachments} kind="order" editable onBusy={setBusy} />
          <ServiceFiles service={s} attachments={attachments} kind="evidence" editable onBusy={setBusy} />
        </section>
      ) : (
        <form onSubmit={submit}>
          <section className="form-card"><div className="section-title"><span>01</span><div><h3>Resultado del servicio</h3><p>Registra si se instaló el GPS o el motivo por el que no se realizó.</p></div></div>
            {error && <p className="report-error" role="alert">{error}</p>}
            <div className="form-grid">
              <label className="field"><span>Resultado</span>
                <select className={status === "realizado" ? "result-success" : status === "no_realizado" ? "result-failure" : ""} name="result" value={status} onChange={(e) => setStatus(e.target.value)} required>
                  <option value="" disabled>Selecciona el resultado</option><option value="realizado">Realizado</option><option value="no_realizado">No realizado</option>
                </select></label>
              <label className="field wide"><span>{status === "realizado" ? "Comentarios (opcional)" : "Motivo / comentarios"}</span>
                <textarea name="comments" defaultValue={s.resultComments ?? ""} required={status !== "realizado"} rows={3} maxLength={5000} /></label>
            </div>
            <ServiceFiles service={s} attachments={attachments} kind="order" editable onBusy={setBusy} />
            <ServiceFiles service={s} attachments={attachments} kind="evidence" editable onBusy={setBusy} />
            <div className="form-actions">
              <button type="button" className="secondary" onClick={finished ? () => setRectifying(false) : back}>Cancelar</button>
              <button className="primary" disabled={action.isPending || busy}>{action.isPending ? "Guardando…" : "Guardar resultado"}</button>
            </div>
          </section>
        </form>
      )}
    </section>
  );
}

// ---------- Pausa e historial / Ver servicio ----------

function Lifecycle({ detail }: { detail: ServiceDetail }) {
  const { service: s, units, events, attachments } = detail;
  const user = useUser();
  const actor = actorOf(user);
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const viewOnly = search.get("ver") === "1";
  const reopen = can.reopen(actor, s.status);
  const [confirm, setConfirm] = useState(reopen && search.get("reabrir") === "1");
  const [error, setError] = useState("");
  const action = useServiceAction(s.id);
  const paused = s.status === "pausado";
  const allowed = reopen || can.pause(actor, s.status) || can.resume(actor, s.status);
  const kind = reopen ? "reopen" : paused ? "resume" : "pause";
  const label = reopen ? "Reabrir folio" : paused ? "Reactivar servicio" : "Pausar servicio";
  const reasonLabel = reopen ? "Motivo de reapertura" : paused ? "Motivo de reactivación" : "Motivo de pausa";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const reason = String(new FormData(form).get("reason") ?? "").trim();
    setError("");
    action.mutate({ path: "lifecycle", body: { version: s.version, action: kind, reason } }, {
      onSuccess: () => { form.reset(); setConfirm(false); },
      onError: (e) => setError(e.message),
    });
  }

  return (
    <section className="form-wrap coordination-wrap">
      <div className="form-intro">
        <button type="button" className="back" onClick={() => navigate("/")}>← Volver</button>
        <h2>{viewOnly ? "Ver servicio" : "Historial"} · {s.folio}</h2>
        <ServiceStatus service={s} />
      </div>
      <RequestDetails service={s} units={units} attachments={attachments} showFuelAndColor={user.role === "tracker" || user.role === "results"}
        showSheetRow={viewOnly && can.syncSheet(actor)} />
      {user.role === "viewer" && (
        <section className="form-card"><div className="section-title"><div><h3>Consulta del servicio · Solo lectura</h3><p>Solicitud, coordinación, resultado y documentos</p></div></div>
          <ServiceStatus service={s} /><ViewerDetails service={s} /></section>
      )}
      {allowed && (
        <section className="form-card lifecycle-panel">
          {!confirm ? <button type="button" className="lifecycle-button" onClick={() => setConfirm(true)}>{label}</button> : (
            <form onSubmit={submit}>
              <h3>{label}</h3>
              <p>{kind === "pause" ? "El servicio quedará pausado hasta que lo reactiven." : "El folio volverá a Solicitado. ATC podrá coordinar una nueva cita y los datos anteriores quedarán en el historial."}</p>
              <label className="field"><span>{reasonLabel}</span><textarea name="reason" required maxLength={1000} rows={3} /></label>
              {error && <p className="report-error" role="alert">{error}</p>}
              <div className="form-actions">
                <button type="button" className="secondary" disabled={action.isPending} onClick={() => { setConfirm(false); setError(""); }}>Cancelar</button>
                <button type="submit" className="lifecycle-button" disabled={action.isPending}>{action.isPending ? "Guardando…" : `Confirmar ${reopen ? "reapertura" : paused ? "reactivación" : "pausa"}`}</button>
              </div>
            </form>
          )}
        </section>
      )}
      <ServiceTimeline service={s} events={events} />
    </section>
  );
}
