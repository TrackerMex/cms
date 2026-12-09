import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  completedAttributeDistribution, completedServiceDistribution, dailyServices, fleetMatches, fleetReport, hasArrivalTime,
  installationReport, outcomeByType, type CamposRow, type FleetFilter, type FleetUnit,
} from "@shared/campos";
import { mexicoDate } from "@shared/domain";
import { api } from "../lib/api";

type Campos = { rows: CamposRow[]; fetchedAt: string };
type SortKey = "folio" | "unit" | "installed" | "months" | "expiry" | "days";
const fmt = (date: string | null) => (date ? date.split("-").reverse().join("/") : "Sin dato");
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

function sortFleet(units: FleetUnit[], key: SortKey, direction: "asc" | "desc") {
  const value = (r: FleetUnit): string | number | null =>
    key === "unit" ? `${r.brand} ${r.model} ${r.year} ${r.agency}`.trim() : key === "folio" ? r.folio || r.vin || null : r[key];
  return [...units].sort((a, b) => {
    const av = value(a), bv = value(b);
    if (av === null || av === "") return bv === null || bv === "" ? 0 : 1;
    if (bv === null || bv === "") return -1;
    const result = typeof av === "number" && typeof bv === "number" ? av - bv : collator.compare(String(av), String(bv));
    return direction === "desc" ? -result : result;
  });
}

function Bars({ title, values, limit = 8 }: { title: string; values: [string, number][]; limit?: number }) {
  const max = Math.max(1, ...values.map((v) => v[1]));
  return (
    <article className="campos-chart"><h4>{title}</h4>
      {values.length ? values.slice(0, limit).map(([label, count]) => (
        <div className="campos-bar" key={label}><div><span>{label}</span><strong>{count}</strong></div>
          <div className="campos-track"><i style={{ width: `${(count / max) * 100}%`, ...(label === "Servicios no realizados" ? { background: "#dc4c58" } : {}) }} /></div></div>
      )) : <p>Sin datos para esta selección.</p>}
      {values.length > limit && <small>Se muestran las {limit} categorías principales.</small>}
    </article>
  );
}

/** "Plan Detallado Custom Lab": histórico de la hoja publicada (mismo diseño que el CRM original). */
export function CamposDashboard() {
  const [refresh, setRefresh] = useState(0);
  const { data, error, isFetching } = useQuery({
    queryKey: ["reports", "campos", refresh],
    queryFn: () => api<Campos>(`/reports/campos${refresh ? "?refresh=1" : ""}`),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    placeholderData: (previous) => previous,
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<"asc" | "desc">("desc");
  const [sortKey, setSortKey] = useState<SortKey>("days");
  const today = mexicoDate();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const fleet = useMemo(() => fleetReport(rows, today), [rows, today]);
  const done = rows.filter((r) => r.status === "REALIZADO").length;
  const failed = rows.filter((r) => r.status === "NO REALIZADO").length;
  const q = search.toLocaleLowerCase("es");
  const units = sortFleet(fleet.units.filter((r) => `${r.folio} ${r.vin} ${r.brand} ${r.model} ${r.plates} ${r.agency}`.toLocaleLowerCase("es").includes(q) && fleetMatches(r.days, filter)), sortKey, sort);
  const pages = Math.max(1, Math.ceil(units.length / 20));
  const current = Math.min(page, pages);
  const years = [...new Set([Number(today.slice(0, 4)), ...rows.filter((r) => r.date).map((r) => Number(r.date!.slice(0, 4)))])].sort((a, b) => b - a);
  const cards: [string, string | number][] = [["Servicios históricos", rows.length], ["Realizados", done], ["No realizados", failed], ["Éxito de servicios", done + failed ? `${Math.round((done / (done + failed)) * 100)}%` : "—"]];
  const vigencias: [string, number, string][] = [["Vencidos", fleet.expired, "gray"], ["Vencen en 1–30 días", fleet.due30, "red"], ["Vencen en 31–90 días", fleet.due90, "amber"], ["Más de 90 días", fleet.valid, "green"],
    ...(fleet.dueToday ? [["Vencen hoy", fleet.dueToday, "red"] as [string, number, string]] : []), ...(fleet.unknown ? [["Sin vigencia calculable", fleet.unknown, "gray"] as [string, number, string]] : [])];
  const columns: { key: SortKey; label: string }[] = [{ key: "folio", label: "Folio / VIN" }, { key: "unit", label: "Unidad / agencia" }, { key: "installed", label: "Instalación" }, { key: "months", label: "Plazo" }, { key: "expiry", label: "Vencimiento" }, { key: "days", label: "Días restantes" }];

  return (
    <section className="reports-source campos-dashboard">
      <div className="reports-source-heading"><div><h3>Plan Detallado Custom Lab</h3></div>
        <button type="button" className="primary" disabled={isFetching} onClick={() => setRefresh((n) => n + 1)}>{isFetching ? "Consultando…" : "Actualizar informes"}</button></div>
      {error && <div role="alert" className="report-error">{error.message}{data && " Se conserva la última lectura; los datos pueden estar desactualizados."}</div>}
      {!data ? <div className="reports-notice" role="status">{isFetching ? "Consultando la hoja de Custom Lab…" : "Sin datos disponibles. Pulsa Actualizar informes para reintentar."}</div> : (
        <>
          <div className="reports-kpis">{cards.map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
          <TodayServices rows={dailyServices(rows, today)} today={today} />
          <section className="campos-monthly">
            <div className="reports-source-heading"><div><h3>Servicios por mes</h3></div>
              <label>Año <select aria-label="Año del informe mensual" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((v) => <option key={v} value={v}>{v}</option>)}</select></label></div>
            <MonthlyInstallationChart rows={rows} year={year} />
          </section>
          <div className="reports-modules campos-charts">
            <div><Bars title="Tipo de servicio · histórico" values={completedServiceDistribution(rows)} limit={10} /></div>
            <Bars title="Bloqueo de motor · servicios realizados" values={completedAttributeDistribution(rows, "block")} />
            <Bars title="Marca de unidad · servicios realizados" values={completedAttributeDistribution(rows, "brand")} />
            <Bars title="Combustible · servicios realizados" values={completedAttributeDistribution(rows, "fuel")} />
          </div>
          <div className="campos-fleet-heading"><h3>Vigencia de la flota registrada</h3></div>
          <div className="campos-vigencias">{vigencias.map(([label, value, color]) => <article className={`vig-${color}`} key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
          <div className="campos-fleet-heading"><h3>Unidades y días restantes</h3></div>
          <div className="campos-filters">
            <label>Buscar<input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Folio, VIN, placas o agencia" /></label>
            <label>Vigencia<select value={filter} onChange={(e) => { setFilter(e.target.value as FleetFilter); setPage(1); }}>
              <option value="all">Todas las unidades</option><option value="expired">Vencidos</option><option value="today">Vencen hoy</option><option value="due30">Vencen en 1–30 días</option>
              <option value="due90">Vencen en 31–90 días</option><option value="valid">Más de 90 días</option><option value="unknown">Sin vigencia calculable</option></select></label>
          </div>
          <div className="campos-table-wrap">
            <table className="campos-table">
              <thead><tr>{columns.map((c) => (
                <th key={c.key} scope="col" aria-sort={sortKey === c.key ? (sort === "desc" ? "descending" : "ascending") : "none"}>
                  <button type="button" className={`campos-sort-heading ${sortKey === c.key ? "active" : ""}`} aria-label={`Ordenar ${c.label} ${sortKey === c.key && sort === "desc" ? "de menor a mayor" : "de mayor a menor"}`}
                    onClick={() => { setSort(sortKey === c.key && sort === "desc" ? "asc" : "desc"); setSortKey(c.key); setPage(1); }}>
                    {c.label}<span aria-hidden="true">{sortKey === c.key ? (sort === "desc" ? "↓" : "↑") : "↓"}</span></button>
                </th>
              ))}</tr></thead>
              <tbody>{units.slice((current - 1) * 20, current * 20).map((r) => (
                <tr key={r.row}>
                  <td><strong>{r.folio}</strong><small>{r.vin || "Sin VIN"}</small></td>
                  <td><strong>{r.brand} {r.model} {r.year}</strong><small>{r.agency || "Sin agencia"} · {r.plates || "Sin placas"}</small></td>
                  <td>{fmt(r.installed)}</td><td>{r.months ? `${r.months} meses` : "Sin dato"}</td><td>{fmt(r.expiry)}</td>
                  <td><span className={`campos-days ${r.days === null ? "unknown" : r.days < 0 ? "expired" : r.days <= 30 ? "urgent" : r.days <= 90 ? "due" : "valid"}`}>
                    {r.days === null ? "Sin datos" : r.days < 0 ? `Vencido hace ${-r.days} días` : r.days === 0 ? "Vence hoy" : `${r.days} días`}</span></td>
                </tr>
              ))}</tbody>
            </table>
            {!units.length && <p className="reports-rule">No hay unidades que coincidan con los filtros.</p>}
          </div>
          <div className="campos-pagination"><span>{units.length} unidades · Página {current} de {pages}</span>
            <button type="button" className="secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button>
            <button type="button" className="secondary" disabled={current >= pages} onClick={() => setPage(current + 1)}>Siguiente</button></div>
        </>
      )}
    </section>
  );
}

function MetricIcon({ kind }: { kind: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === "total" ? <><rect x="4" y="5" width="16" height="16" rx="3" /><path d="M8 3v4m8-4v4M4 11h16m-11 5h6" /></>
        : kind === "arrival" ? <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2m-9 2 2 2 4-4" /></>
        : kind === "done" ? <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>
        : kind === "failed" ? <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>
        : <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
    </svg>
  );
}

function TodayServices({ rows, today }: { rows: CamposRow[]; today: string }) {
  const groups = outcomeByType(rows);
  const sum = (k: "done" | "failed" | "inProgress" | "pending") => groups.reduce((n, g) => n + g[k], 0);
  const counts = [
    { label: "Agendados", value: rows.length, color: "total" }, { label: "Llegada del técnico", value: rows.filter((r) => hasArrivalTime(r.arrivalTime)).length, color: "arrival" },
    { label: "Realizados", value: sum("done"), color: "done" }, { label: "No realizados", value: sum("failed"), color: "failed" },
    { label: "En proceso", value: sum("inProgress"), color: "progress" }, { label: "Pendientes", value: sum("pending"), color: "pending" },
  ];
  return (
    <section className="today-summary" aria-labelledby="today-services-title">
      <div className="today-summary-title"><span className="today-eyebrow">RESUMEN DEL DÍA</span><h3 id="today-services-title">Servicios de hoy</h3><p>{today.split("-").reverse().join("/")} · Ciudad de México</p></div>
      <dl className="today-summary-counts">{counts.map((c) => (
        <div key={c.color} className={`today-summary-${c.color}`} title={c.color === "arrival" ? "Servicios de hoy con hora de llegada registrada en la columna C. Este conteo es independiente del resultado." : undefined}>
          <dt><span className="today-metric-icon"><MetricIcon kind={c.color} /></span>{c.label}</dt><dd>{c.value}</dd></div>
      ))}</dl>
      <section className="service-outcome-summary" aria-labelledby="service-outcome-title">
        <h4 id="service-outcome-title">Servicios de hoy por tipo</h4>
        <div className="service-outcome-scroll"><table>
          <thead><tr><th scope="col">Tipo de servicio</th><th scope="col">Total</th><th scope="col" className="outcome-done">Realizados</th><th scope="col" className="outcome-failed">No realizados</th><th scope="col" className="outcome-progress">En proceso</th><th scope="col" className="outcome-pending">Pendientes</th></tr></thead>
          <tbody>{groups.map((g) => (
            <tr key={g.key}><th scope="row">{g.label}</th><td><strong>{g.total}</strong></td><td><span className="outcome-done">{g.done}</span></td><td><span className="outcome-failed">{g.failed}</span></td>
              <td><span className="outcome-progress">{g.inProgress}</span></td><td><span className="outcome-pending">{g.pending}</span></td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </section>
  );
}

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const COLORS = { devices: "#5844ef", units: "#087e80" };

function MonthlyInstallationChart({ rows, year }: { rows: CamposRow[]; year: number }) {
  const months = installationReport(rows, year);
  const width = 1200, height = 510, left = 70, right = 45, top = 100, bottom = height - 65;
  const plot = bottom - top;
  const peak = Math.max(...months.map((m) => m.total));
  const step = peak > 100 ? 50 : peak > 25 ? 10 : 5;
  const max = Math.max(step, Math.ceil((peak * 1.12) / step) * step);
  const x = (i: number) => left + ((i + 0.5) * (width - left - right)) / 12;
  const y = (v: number) => bottom - (v / max) * plot;
  const ticks = Array.from({ length: 6 }, (_, i) => Math.round((max * i) / 5));
  const last = months.reduce((idx, m, i) => (m.total > 0 ? i : idx), -1);
  const unitPoints = months.slice(0, last + 1).map((m, i) => `${x(i)},${y(m.units)}`).join(" ");
  return (
    <article className="monthly-mixed-chart">
      <div className="mixed-heading"><h4>Unidades y dispositivos GPS · Custom Lab</h4>
        <div className="mixed-legend"><span><i style={{ background: COLORS.devices }} />GPS instalados</span><span><i className="line" style={{ background: COLORS.units }} />Unidades únicas por mes</span></div></div>
      <div className="mixed-scroll">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Unidades únicas y dispositivos GPS instalados por mes en ${year}`}>
          <text x={left} y={34} className="mixed-axis-title">Acumulado de GPS</text>
          {months.slice(0, last + 1).map((m, i) => (
            <g key={m.month} aria-label={`${MONTHS[i]}: ${m.accumulated} GPS acumulados`}>
              <rect x={x(i) - 29} y={46} width={58} height={24} rx={5} fill="#f8fafd" stroke="#cad3e3" /><text x={x(i)} y={62} className="mixed-value">{m.accumulated}</text>
            </g>
          ))}
          {ticks.map((t) => <g key={t}><line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke="#edf0f5" /><text x={left - 12} y={y(t) + 4} textAnchor="end" className="mixed-axis">{t}</text></g>)}
          <line x1={left} x2={left} y1={top} y2={bottom} stroke="#dce0e7" />
          <text transform={`translate(20 ${(top + bottom) / 2}) rotate(-90)`} textAnchor="middle" className="mixed-axis-title">Unidades y GPS por mes</text>
          {months.map((m, i) => {
            const c = x(i);
            const label = `${MONTHS[i]}: ${m.units} unidades únicas, ${m.total} GPS, ${m.accumulated} GPS acumulados.`;
            return (
              <g key={m.month} tabIndex={0} aria-label={label}><title>{label}</title>
                {m.total > 0 && <rect x={c - 27} y={y(m.total)} width={54} height={bottom - y(m.total)} fill={COLORS.devices} />}
                {m.total > 0 && <g><rect x={c - 20} y={y(m.total) - 24} width={40} height={20} rx={5} fill="white" stroke="#cad3e3" /><text x={c} y={y(m.total) - 10} className="mixed-value">{m.total}</text></g>}
                <text x={c} y={bottom + 25} textAnchor="middle" className="mixed-month">{MONTHS[i]}</text>
              </g>
            );
          })}
          <g pointerEvents="none">
            {unitPoints && <polyline points={unitPoints} fill="none" stroke={COLORS.units} strokeWidth={2.5} strokeDasharray="6 4" strokeLinejoin="round" />}
            {months.map((m, i) => {
              if (!m.total) return null;
              const c = x(i), point = y(m.units), barTop = y(m.total);
              const labelTop = point - 31 < barTop - 4 ? barTop - 51 : point - 31; // no encimar con la etiqueta de la barra
              return (
                <g key={m.month}><circle cx={c} cy={point} r={5} fill={COLORS.units} stroke="white" strokeWidth={1.5} />
                  <rect x={c - 19} y={labelTop} width={38} height={20} rx={5} fill="#eef9f8" stroke={COLORS.units} />
                  <text x={c} y={labelTop + 14} textAnchor="middle" fill={COLORS.units} fontSize={12} fontWeight={700}>{m.units}</text></g>
              );
            })}
          </g>
        </svg>
      </div>
    </article>
  );
}
