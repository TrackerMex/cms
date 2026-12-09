import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { can, SERVICE_TYPES, type ServiceType, type Status } from "@shared/domain";
import { emptyColumnFilters, ServiceColumnFilters, type ColumnFilterState } from "../components/ColumnFilters";
import {
  AttentionBell, rowModeOf, ServiceRowActions, ServiceStatus, ServiceStatusLegend, ServiceTypeBadge, useNow,
} from "../components/ServiceBits";
import { api, type ReportSummary, type ServicePage, type ServiceSummary } from "../lib/api";
import { dmy } from "../lib/labels";
import { actorOf, useUser } from "../lib/session";

export const useSummary = (params = "") =>
  useQuery({ queryKey: ["reports", "summary", params], queryFn: () => api<ReportSummary>(`/reports/summary${params}`), refetchInterval: 60_000 });

const STATUS_FILTERS: { value: Status; label: string }[] = [
  { value: "pendiente", label: "Solicitados" }, { value: "coordinado", label: "Coordinados" }, { value: "reagendado", label: "Reagendados" },
  { value: "en_proceso", label: "En proceso" }, { value: "pausado", label: "Pausados" }, { value: "realizado", label: "Realizados" },
  { value: "no_realizado", label: "No realizados" }, { value: "cancelado", label: "Cancelados" },
];

export function useServiceList(params: Record<string, string>, refetchInterval = 15_000) {
  return useInfiniteQuery({
    queryKey: ["services", "list", params],
    queryFn: ({ pageParam }) => {
      const search = new URLSearchParams({ limit: "200", ...params });
      if (pageParam) search.set("before", String(pageParam));
      return api<ServicePage>(`/services?${search}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval,
  });
}

const unitLabel = (s: ServiceSummary) => s.firstUnit
  ? `${s.firstUnit.brand} ${s.firstUnit.model} ${s.firstUnit.version} ${s.firstUnit.year}`.replace(/\s+/g, " ").trim() : "Sin unidad";

/** Inicio: bienvenida, indicadores y "Servicios registrados" (mismo diseño del CRM original). */
export function HomePage() {
  const user = useUser();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const actor = actorOf(user);
  const mode = rowModeOf(user.role);
  const summary = useSummary();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [columns, setColumns] = useState<ColumnFilterState>(emptyColumnFilters);
  const list = useServiceList(q ? { q } : {});
  const now = useNow(30_000);
  const services = useMemo(() => list.data?.pages.flatMap((p) => p.services) ?? [], [list.data]);
  const remove = useMutation({
    mutationFn: (s: ServiceSummary) => api(`/services/${s.id}`, { method: "DELETE", body: { folio: s.folio } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["services"] }),
  });

  const options = useMemo(() => ({
    date: [...new Set(services.map((s) => s.requestDate))].sort().reverse().map((value) => ({ value, label: dmy(value) })),
    unit: services.map((s) => ({ value: String(s.id), label: [unitLabel(s), `Folio ${s.folio}`, s.trackerFolio ? `Tracker ${s.trackerFolio}` : "", s.agencyName].filter(Boolean).join(" · ") })),
    type: (Object.keys(SERVICE_TYPES) as ServiceType[]).map((value) => ({ value, label: SERVICE_TYPES[value] })),
    status: STATUS_FILTERS,
  }), [services]);
  const hasColumns = Object.values(columns).some((v) => v !== null);
  const visible = services.filter((s) =>
    (columns.date === null || columns.date.includes(s.requestDate)) && (columns.unit === null || columns.unit.includes(String(s.id))) &&
    (columns.type === null || columns.type.includes(s.serviceType)) && (columns.status === null || columns.status.includes(s.status)));
  const clear = () => { setSearch(""); setColumns(emptyColumnFilters); };
  const total = summary.data?.byTypeStatus.reduce((n, r) => n + r.total, 0) ?? services.length;
  const loading = list.isPending;

  function deleteService(s: ServiceSummary) {
    if (remove.isPending) return;
    if (!window.confirm(`¿Eliminar permanentemente el servicio ${s.folio}? Se borrarán sus datos, historial, notificaciones y archivos. Esta acción no se puede deshacer.`)) return;
    remove.mutate(s);
  }

  return (
    <section className="dashboard">
      {remove.error && <div className="form-error" role="alert">{remove.error.message}<button onClick={() => remove.reset()}>×</button></div>}
      <div className="welcome">
        <div>
          <p className="eyebrow light">AGENDA DE SERVICIOS · {user.organization.toUpperCase()}</p>
          <h2>Buen día, {user.displayName}</h2>
          <p>{total ? `Tienes ${total} servicio${total === 1 ? "" : "s"} registrado${total === 1 ? "" : "s"}.` : "No tienes servicios programados por el momento."}</p>
        </div>
        {can.createService(actor) && <button className="primary" onClick={() => navigate("/servicios/nuevo")}>＋ Agendar servicio</button>}
      </div>

      {user.role === "results" ? (
        <CamposOverview loading={summary.isPending} pending={summary.data?.pendingResults ?? 0} upcoming={summary.data?.upcoming ?? 0} closed={summary.data?.closedThisMonth ?? 0}
          onPending={() => navigate("/servicios?alcance=pendientes")}
          onAgenda={() => navigate(`/agenda${summary.data?.firstUpcoming ? `?fecha=${summary.data.firstUpcoming}` : ""}`)}
          onClosed={() => navigate("/servicios?alcance=cerrados")} />
      ) : (
        <div className="stats">
          <Stat icon="▣" tone="orange" label="Servicios de hoy" value={summary.data?.requestedToday ?? 0} note={summary.data?.requestedToday ? "Programados" : "Sin pendientes"} />
          <Stat icon="✓" tone="green" label="Registrados este mes" value={summary.data?.requestedThisMonth ?? 0} note={summary.data?.requestedThisMonth ? "En la base de datos" : "Sin registros"} />
          <Stat icon="⌁" tone="blue" label="Próximos 7 días" value={summary.data?.requestedWeek ?? 0} note={summary.data?.requestedWeek ? "Ver detalle abajo" : "Agenda libre"} />
        </div>
      )}

      <div className="table-card home-services-card">
        <div className="card-heading"><div>
          <h3>Servicios registrados</h3><p>Información guardada en la base de datos</p>
          <ServiceStatusLegend />
          <div className="home-service-search" role="search" aria-label="Buscar servicios">
            <label htmlFor="home-service-query">Buscar servicio</label>
            <div>
              <input id="home-service-query" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="VIN, folio, folio Tracker, cliente, agencia o vehículo…" />
              {(search || hasColumns) && <button type="button" onClick={clear}>Limpiar filtros</button>}
            </div>
            <p role="status">{visible.length} de {services.length}{list.hasNextPage ? "+" : ""} servicios</p>
          </div>
        </div></div>
        <ServiceColumnFilters options={options} filters={columns} onChange={setColumns} />
        {list.error ? <div className="empty-services"><p className="report-error">{list.error.message}</p></div>
          : loading ? <div className="empty-services"><p>Cargando servicios…</p></div>
          : !services.length && !q ? (
            <div className="empty-services"><span>＋</span><h3>Aún no hay servicios agendados</h3><p>Cuando Custom Lab registre un servicio aparecerá en esta sección.</p>
              {can.createService(actor) && <button className="primary" onClick={() => navigate("/servicios/nuevo")}>Agendar primer servicio</button>}</div>
          ) : !visible.length ? (
            <div className="empty-services"><h3>No encontramos servicios</h3><p>Cambia los filtros de las columnas o la búsqueda.</p><button type="button" className="secondary" onClick={clear}>Limpiar filtros</button></div>
          ) : visible.map((s) => {
            const [year, month, day] = s.requestDate.split("-");
            const monthName = new Intl.DateTimeFormat("es-MX", { month: "short" }).format(new Date(Number(year), Number(month) - 1, Number(day))).replace(".", "").toUpperCase();
            return (
              <div className="service-row" key={s.id}>
                <div className="service-request-date"><AttentionBell service={s} now={now} /><span className="date"><b>{day}</b>{monthName}</span></div>
                <div>
                  <strong>{SERVICE_TYPES[s.serviceType]} · {unitLabel(s)}{s.unitCount > 1 ? ` · ${s.unitCount} unidades` : ""}</strong>
                  <small>Folio {s.folio} · {s.agencyName}{s.trackerFolio ? ` · Tracker ${s.trackerFolio}` : ""}</small>
                </div>
                <ServiceTypeBadge type={s.serviceType} createdBy={s.createdByName} />
                <ServiceStatus service={s} />
                <div className="service-actions">
                  <ServiceRowActions service={s} mode={mode} onDelete={can.deleteService(actor) ? () => deleteService(s) : undefined} deleting={remove.isPending} />
                </div>
              </div>
            );
          })}
        {list.hasNextPage && <div className="v2-more"><button className="secondary" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? "Cargando…" : "Cargar servicios anteriores"}</button></div>}
      </div>
    </section>
  );
}

function Stat({ icon, tone, label, value, note }: { icon: string; tone: string; label: string; value: number; note: string }) {
  return <article><span className={`stat-icon ${tone}`}>{icon}</span><div><small>{label}</small><strong>{value}</strong></div><em>{note}</em></article>;
}

function CamposOverview({ loading, pending, upcoming, closed, onPending, onAgenda, onClosed }: {
  loading: boolean; pending: number; upcoming: number; closed: number; onPending: () => void; onAgenda: () => void; onClosed: () => void;
}) {
  const cards: { tone: string; title: string; count: number; label: string; action: () => void; icon: ReactNode }[] = [
    { tone: "amber", title: "Resultados pendientes", count: pending, label: "Ver servicios pendientes", action: onPending,
      icon: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 13l3 3 5-6" /></> },
    { tone: "purple", title: "Citas en los próximos 7 días", count: upcoming, label: "Abrir agenda", action: onAgenda,
      icon: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18m-13 4h.01m4 0h.01m4 0h.01m-8 3.5h.01m4 0h.01m4 0h.01" /></> },
    { tone: "green", title: "Servicios cerrados este mes", count: closed, label: "Ver servicios cerrados", action: onClosed,
      icon: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></> },
  ];
  return (
    <section className="stats campos-overview" aria-label="Resumen de operación" aria-busy={loading}>
      {cards.map(({ tone, title, count, label, action, icon }) => (
        <article key={tone}>
          <span className="campos-overview-icon" data-tone={tone} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
          </span>
          <div><h3>{title}</h3><strong>{loading ? "—" : count}</strong><button type="button" onClick={action}>{label} <span aria-hidden="true">→</span></button></div>
        </article>
      ))}
    </section>
  );
}
