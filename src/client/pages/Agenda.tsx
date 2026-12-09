import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { isScheduled, mexicoDate, SERVICE_TYPES } from "@shared/domain";
import { ServiceActionButton } from "../components/ServiceBits";
import { api, type AgendaItem } from "../lib/api";
import { STATE, type StateColor } from "../lib/labels";
import { useUser } from "../lib/session";

const dateKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function monthDays(year: number, month: number) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const count = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, i) => new Date(year, month, 1 - offset + i));
}
const labelDate = (key: string) => new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${key}T12:00:00`));
const colorOf = (s: AgendaItem): StateColor => STATE[s.status].color;

/** Agenda mensual: fecha de cita de Tracker o, si no hay, la fecha solicitada (igual que el CRM original). */
export default function AgendaPage() {
  const user = useUser();
  const [, navigate] = useLocation();
  const today = mexicoDate();
  const requested = new URLSearchParams(useSearch()).get("fecha");
  const start = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : today;
  const [month, setMonth] = useState(start.slice(0, 7));
  const [selected, setSelected] = useState(start);
  const [filter, setFilter] = useState<StateColor | "">("");
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  const days = useMemo(() => monthDays(year, monthNumber - 1), [year, monthNumber]);
  const from = dateKey(days[0]!), to = dateKey(days.at(-1)!);
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: ["services", "agenda", from, to],
    queryFn: () => api<{ services: AgendaItem[] }>(`/services/agenda?from=${from}&to=${to}`),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });
  const visible = (data?.services ?? []).filter((s) => !filter || colorOf(s) === filter);
  const dayServices = visible.filter((s) => s.day === selected).sort((a, b) => (a.appointmentTime || "99:99").localeCompare(b.appointmentTime || "99:99") || a.id - b.id);
  const monthServices = visible.filter((s) => s.day.startsWith(month));
  function move(amount: number) { const key = dateKey(new Date(year, monthNumber - 1 + amount, 1)); setMonth(key.slice(0, 7)); setSelected(key); }
  const unitText = (s: AgendaItem) => `${s.units[0]?.brand ?? ""} ${s.units[0]?.model ?? ""}`.trim();

  return (
    <section className="agenda-page">
      <div className="report-intro">
        <div><p className="eyebrow">PROGRAMACIÓN DE SERVICIOS</p><h2>Agenda de servicios</h2><p>Consulta las citas y los resultados registrados por Tracker.</p></div>
        <button className="secondary" disabled={isFetching} onClick={() => void refetch()}>{isFetching ? "Actualizando…" : "↻ Actualizar"}</button>
      </div>
      <div className="agenda-legend" aria-label="Colores del calendario">
        <span><i className="blue" />Pausados</span><span><i className="yellow" />Coordinados</span><span><i className="orange" />Reagendados</span>
        <span><i className="green" />Terminados · Realizados</span><span><i className="gray" />Pendientes · Solicitados</span><span><i className="red" />Terminados · No realizados</span>
      </div>
      <div className="agenda-toolbar">
        <div className="agenda-month-buttons">
          <button onClick={() => move(-1)} aria-label="Mes anterior">←</button>
          <h3>{new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric" }).format(new Date(year, monthNumber - 1, 1))}</h3>
          <button onClick={() => move(1)} aria-label="Mes siguiente">→</button>
          <button onClick={() => { setMonth(today.slice(0, 7)); setSelected(today); }}>Hoy</button>
        </div>
        <label>Mostrar<select value={filter} onChange={(e) => setFilter(e.target.value as StateColor | "")}>
          <option value="">Todos los servicios</option><option value="blue">Pausados</option><option value="yellow">Coordinados</option><option value="orange">Reagendados</option>
          <option value="green">Terminados · Realizados</option><option value="gray">Pendientes / cancelados</option><option value="red">Terminados · No realizados</option>
        </select></label>
      </div>
      <p className="agenda-note">Se usa la fecha de cita de Tracker; si aún no existe, se muestra la fecha solicitada. Ambos resultados cuentan como terminados: verde realizado y rojo no realizado. Los cancelados aparecen en gris.</p>
      {error ? <div role="alert" className="report-error">No se pudo cargar la agenda: {error.message} <button onClick={() => void refetch()}>Reintentar</button></div>
        : isPending ? <p className="report-loading" role="status">Cargando agenda…</p> : (
          <>
            <p className="report-scope">{monthServices.length} servicios en el mes{filter ? " con el filtro seleccionado" : ""} · Selecciona un día para ver sus detalles.</p>
            <div className="agenda-calendar" aria-label="Calendario mensual">
              <div className="agenda-weekdays">{["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => <span key={d}>{d}</span>)}</div>
              <div className="agenda-grid">{days.map((day) => {
                const key = dateKey(day);
                const events = visible.filter((s) => s.day === key).sort((a, b) => (a.appointmentTime || "99").localeCompare(b.appointmentTime || "99"));
                return (
                  <div key={key} className={`agenda-day ${day.getMonth() !== monthNumber - 1 ? "outside" : ""} ${selected === key ? "selected" : ""} ${today === key ? "today" : ""}`}>
                    <button className="agenda-day-number" aria-label={`${labelDate(key)}, ${events.length} servicios`} aria-pressed={selected === key}
                      onClick={() => { setSelected(key); if (day.getMonth() !== monthNumber - 1) setMonth(key.slice(0, 7)); }}>{day.getDate()}</button>
                    <div className="agenda-events">
                      {events.slice(0, 3).map((s) => (
                        <button key={s.id} className={`agenda-event ${colorOf(s)}`} onClick={() => setSelected(key)}
                          title={`${s.appointmentTime || "Sin horario"} · ${s.folio} · ${unitText(s)} · ${STATE[s.status].label}`} aria-label={`${s.folio}, ${SERVICE_TYPES[s.serviceType]}, ${STATE[s.status].label}`}>
                          <strong>{s.appointmentTime?.slice(0, 5) || "Sin hora"} · {s.folio}</strong>
                          <span>{unitText(s)}{s.units.length > 1 ? ` · ${s.units.length} unidades` : ""}</span>
                          <small>{STATE[s.status].label}</small>
                        </button>
                      ))}
                      {events.length > 3 && <button className="agenda-more" onClick={() => setSelected(key)}>+{events.length - 3} más</button>}
                    </div>
                    <div className="agenda-mobile-dots">{events.slice(0, 4).map((s) => <span key={s.id} className={colorOf(s)} />)}{events.length > 4 && <small>+{events.length - 4}</small>}</div>
                  </div>
                );
              })}</div>
            </div>
            <article className="report-panel agenda-day-details">
              <div className="report-list-title"><div><h3>{labelDate(selected)}</h3><p>{dayServices.length} servicios{filter ? " con el filtro seleccionado" : ""}</p></div></div>
              {!dayServices.length ? (
                <div className="report-empty"><h4>Sin servicios para este día</h4><p>Selecciona otra fecha o cambia el filtro para consultar la agenda.</p></div>
              ) : (
                <div className="agenda-detail-list">{dayServices.map((s) => {
                  const state = STATE[s.status];
                  return (
                    <article key={s.id} className={`agenda-detail ${state.color}`}>
                      <div className="agenda-detail-heading">
                        <strong>{s.appointmentTime?.slice(0, 5) || "Horario por confirmar"}</strong>
                        <div className="agenda-detail-actions"><span>{state.label}</span>
                          {user.role === "results" && isScheduled(s.status) && <ServiceActionButton action="result" folio={s.folio} onClick={() => navigate(`/servicios/${s.id}/resultado`)} />}
                        </div>
                      </div>
                      <h4>{SERVICE_TYPES[s.serviceType]} · {unitText(s)}</h4>
                      <dl>
                        <div><dt>Folio</dt><dd>{s.folio}</dd></div>
                        <div><dt>Técnico</dt><dd>{s.technician || "Por asignar"}</dd></div>
                        <div><dt>Lugar</dt><dd>{s.agencyName}</dd></div>
                        <div><dt>Dirección</dt><dd>{s.agencyAddress}</dd></div>
                      </dl>
                      {s.units.length > 1 && (
                        <div className="folio-unit-list"><strong>{s.units.length} unidades en este folio · cita y resultado compartidos</strong>
                          <ol>{s.units.map((u, i) => <li key={i}><b>{u.brand} {u.model} {u.version} {u.year}</b><small>VIN {u.vin}{u.plates ? ` · Placas ${u.plates}` : ""} · {u.termMonths} meses</small></li>)}</ol>
                        </div>
                      )}
                      {!s.appointmentDate && <p>Fecha solicitada · Pendiente de confirmar cita con Tracker</p>}
                      {s.status === "pausado" && <p><b>Motivo de pausa:</b> {s.pauseReason || "Consulta el historial del servicio"}</p>}
                      {s.resultComments && <p><b>Resultado:</b> {s.resultComments}</p>}
                    </article>
                  );
                })}</div>
              )}
            </article>
          </>
        )}
    </section>
  );
}
