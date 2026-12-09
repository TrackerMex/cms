import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { mexicoDate, SERVICE_TYPES, type ServiceType, type Status } from "@shared/domain";
import { rowModeOf, ServiceRowActions, ServiceStatus, ServiceStatusLegend, ServiceTypeBadge } from "../components/ServiceBits";
import { api, type ServiceStats } from "../lib/api";
import { COORDINATION_LABEL, dmy, OUTCOME_LABEL, OUTCOME_ORDER, STATE } from "../lib/labels";
import { useUser } from "../lib/session";
import { useServiceList } from "./Home";

const COLORS: Record<Status, string> = {
  reagendado: "#a64b00", en_proceso: "#7047a3", realizado: "#17633b", no_realizado: "#a31d2d", coordinado: "#745000", cancelado: "#4e535d", pendiente: "#4e535d", pausado: "#245fa5",
};
const KPI_LABEL: Record<Status, string> = {
  reagendado: "Reagendados", en_proceso: "En proceso", realizado: "Realizados", no_realizado: "No realizados", coordinado: "Coordinados",
  cancelado: "Cancelados", pausado: "Pausados", pendiente: "Pendientes · Solicitados",
};
const TYPES = Object.keys(SERVICE_TYPES) as ServiceType[];

/** "Servicios": resumen de resultados con filtros (mismo diseño que el CRM original). */
export function ServicesPage() {
  const user = useUser();
  const mode = rowModeOf(user.role);
  const [, navigate] = useLocation();
  const scope = new URLSearchParams(useSearch()).get("alcance"); // pendientes | cerrados (desde Inicio)
  const [type, setType] = useState<ServiceType | "">("");
  const [result, setResult] = useState<Status | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState(() => mexicoDate().slice(0, 7));
  const q = useDeferredValue(query.trim());
  const invalidRange = Boolean(from && to && from > to);

  const params = useMemo(() => {
    const p: Record<string, string> = {};
    if (type) p.type = type;
    if (scope === "pendientes") p.status = "coordinado,reagendado";
    else if (scope === "cerrados") { p.status = "realizado,no_realizado"; p.closedMonth = mexicoDate().slice(0, 7); }
    if (result) p.status = p.status ? p.status.split(",").filter((s) => s === result).join(",") || "ninguno" : result;
    if (from) p.from = from;
    if (to) p.to = to;
    if (q) p.q = q;
    return p;
  }, [type, result, from, to, q, scope]);

  const list = useServiceList(params);
  const stats = useQuery({
    queryKey: ["services", "stats", params, month],
    queryFn: () => api<ServiceStats>(`/services/stats?${new URLSearchParams({ ...params, month })}`),
    enabled: !invalidRange,
    placeholderData: (prev) => prev,
  });
  const services = list.data?.pages.flatMap((p) => p.services) ?? [];
  const rows = stats.data?.byTypeStatus ?? [];
  const count = (t: ServiceType | null, s?: Status) => rows.filter((r) => (!t || r.type === t) && (!s || r.status === s)).reduce((n, r) => n + r.total, 0);
  const total = count(null);
  const finished = count(null, "realizado") + count(null, "no_realizado");
  const completion = finished ? Math.round((count(null, "realizado") / finished) * 100) : null;
  const loading = list.isPending || stats.isPending;
  const error = list.error?.message ?? stats.error?.message;
  const filtered = Boolean(type || result || from || to || q);

  function reset() { setType(""); setResult(""); setFrom(""); setTo(""); setQuery(""); }
  const refresh = () => { void list.refetch(); void stats.refetch(); };

  return (
    <section className="services-report">
      <div className="report-intro">
        <div><p className="eyebrow">CONTROL DE OPERACIÓN</p><h2>Resumen de servicios</h2><p>Resultados registrados por el responsable de resultados y seguimiento de cada solicitud.</p></div>
        <button className="secondary" onClick={refresh} disabled={list.isFetching}>{list.isFetching ? "Actualizando…" : "↻ Actualizar"}</button>
      </div>
      {scope && <p className="report-scope"><strong>{scope === "pendientes" ? "Resultados pendientes" : "Servicios cerrados este mes"}</strong> · <button type="button" className="report-clear" onClick={() => navigate("/servicios")}>Ver todos los servicios</button></p>}
      <div className="report-filters">
        <label>Tipo de servicio<select value={type} onChange={(e) => setType(e.target.value as ServiceType | "")}><option value="">Todos los tipos</option>{TYPES.map((t) => <option key={t} value={t}>{SERVICE_TYPES[t]}</option>)}</select></label>
        <label>Resultado<select value={result} onChange={(e) => setResult(e.target.value as Status | "")}><option value="">Todos los resultados</option>{OUTCOME_ORDER.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}</select></label>
        <label>Desde<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Hasta<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="report-search">Buscar<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Folio, VIN, placas, unidad o técnico" /></label>
        <button className="report-clear" onClick={reset}>Limpiar filtros</button>
      </div>
      {invalidRange && <p role="alert" className="report-error">La fecha inicial debe ser anterior o igual a la fecha final.</p>}
      {error ? <div role="alert" className="report-error">No se pudieron actualizar los datos: {error} <button onClick={refresh}>Reintentar</button></div>
        : loading ? <p role="status" className="report-loading">Cargando indicadores…</p> : (
          <>
            <p className="report-scope">{total} servicios · {from || to ? "Período por fecha del servicio" : "Todo el historial"} · Los filtros se aplican a todos los indicadores.</p>
            <div className="report-kpis">
              <article style={{ borderTopColor: "#a64b00" }}>
                <span>Servicios reagendados en el mes</span><strong style={{ color: "#a64b00" }}>{stats.data?.rescheduledInMonth ?? 0}</strong>
                <label>Mes<input type="month" required value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
                <small>Cada servicio cuenta una vez en el mes seleccionado.</small>
              </article>
              <article><span>Terminados · Con resultado</span><strong>{finished}</strong><small>Realizados + no realizados</small></article>
              <article><span>Total de servicios</span><strong>{total}</strong><small>Solicitudes en la selección</small></article>
              {OUTCOME_ORDER.map((o) => (
                <article key={o} style={{ borderTopColor: COLORS[o] }}>
                  <span>{KPI_LABEL[o]}</span><strong style={{ color: COLORS[o] }}>{count(null, o)}</strong>
                  <small>{o === "pendiente" ? `${stats.data?.pendingLate ?? 0} con fecha vencida` : total ? `${Math.round((count(null, o) / total) * 100)}% del total` : "Sin registros"}</small>
                </article>
              ))}
            </div>
            <div className="report-panels">
              <article className="report-panel">
                <h3>Resultado por tipo de servicio</h3><p>Cuántas instalaciones, revisiones y desinstalaciones se completaron.</p>
                <div className="report-table-scroll"><table className="report-breakdown">
                  <thead><tr><th>Servicio</th><th>Total</th><th>Reagendados</th><th>En proceso</th><th>Realizados</th><th>No realizados</th><th>Coordinados</th><th>Cancelados</th><th>Pendientes</th><th>Pausados</th></tr></thead>
                  <tbody>{TYPES.map((t) => <tr key={t}><th scope="row">{SERVICE_TYPES[t]}</th><td>{count(t)}</td>{OUTCOME_ORDER.map((o) => <td key={o}>{count(t, o)}</td>)}</tr>)}</tbody>
                </table></div>
              </article>
              <article className="report-panel report-effectiveness">
                <h3>Efectividad de las visitas</h3><strong>{completion === null ? "—" : `${completion}%`}</strong>
                <p>Realizados entre todos los terminados (realizados y no realizados).</p>
                <div className="report-meter" role="progressbar" aria-label="Efectividad de las visitas" aria-valuenow={completion ?? 0} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${completion ?? 0}%` }} /></div>
                <small>Los pendientes, coordinados, cancelados y pausados no se incluyen.</small>
              </article>
            </div>
            <article className="report-panel">
              <ServiceStatusLegend />
              <div className="report-list-title">
                <div><h3>Detalle de servicios</h3><p>Abre un registro para {mode === "viewer" ? "consultar toda la información en modo de solo lectura" : mode === "results" ? "registrar el resultado de la visita" : mode === "tracker" ? "coordinar o consultar su resultado" : "consultar o editar sus datos"}.</p></div>
                <span>{total} registros</span>
              </div>
              {!services.length ? (
                <div className="report-empty">
                  <h4>{filtered ? "Sin coincidencias" : "Todavía no hay servicios registrados"}</h4>
                  <p>{filtered ? "Cambia o limpia los filtros para ver otros registros." : "Los indicadores se completarán conforme se registren y atiendan servicios."}</p>
                  {filtered && <button className="secondary" onClick={reset}>Limpiar filtros</button>}
                </div>
              ) : (
                <div className="report-table-scroll"><table className="report-detail">
                  <thead><tr><th>Folio / Fecha</th><th>Unidad / Placas</th><th>Tipo</th><th>Estatus actual</th><th>Coordinación / Técnico</th><th><span className="report-sr-only">Acción</span></th></tr></thead>
                  <tbody>{services.map((s) => (
                    <tr key={s.id}>
                      <td><strong>{s.folio}</strong><small>{dmy(s.requestDate)}</small></td>
                      <td><strong>{s.firstUnit ? `${s.firstUnit.brand} ${s.firstUnit.model} ${s.firstUnit.version}` : "—"}{s.unitCount > 1 ? ` · ${s.unitCount} unidades` : ""}</strong><small>{s.firstUnit?.vin}</small></td>
                      <td><ServiceTypeBadge type={s.serviceType} createdBy={s.createdByName} /></td>
                      <td><ServiceStatus service={s} /></td>
                      <td>{COORDINATION_LABEL[s.status] ?? STATE[s.status].label}<small>{s.technician || "Sin técnico asignado"}</small></td>
                      <td><ServiceRowActions service={s} mode={mode} /></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
              {list.hasNextPage && <div className="v2-more"><button className="secondary" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? "Cargando…" : "Cargar más registros"}</button></div>}
            </article>
            <p className="report-note">Los resultados corresponden a lo capturado por el responsable de resultados. Todo resultado cuenta como terminado: realizado en verde y no realizado en rojo. Pendiente es una solicitud sin coordinación; coordinado es una visita agendada por ATC.</p>
          </>
        )}
    </section>
  );
}
