import { CamposDashboard } from "../components/CamposDashboard";
import { useSummary } from "./Home";

/** Informes: histórico de la hoja "Plan Detallado Custom Lab" + actividad del CRM (mismo diseño que el original). */
export default function ReportsPage() {
  const { data, error, isFetching, refetch } = useSummary();
  const rows = data?.byTypeStatus ?? [];
  const count = (status?: string) => rows.filter((r) => !status || r.status === status).reduce((n, r) => n + r.total, 0);
  const done = count("realizado"), failed = count("no_realizado");
  const waiting = isFetching && !data;
  const show = (n: number) => (waiting || error ? "—" : n);
  const cards: [string, number][] = [["Servicios registrados", count()], ["Realizados", done], ["No realizados", failed], ["Pausados", count("pausado")]];
  return (
    <section className="reports-page">
      <div className="reports-intro"><div><h2>Informes</h2></div></div>
      <CamposDashboard />
      <section className="reports-crm">
        <div className="reports-source-heading">
          <div><h3>Actividad registrada en el CRM</h3><p>Fuente: esta plataforma. Estas cifras no incluyen el histórico de Google Sheets.</p></div>
          <button type="button" className="secondary" onClick={() => void refetch()} disabled={isFetching}>{isFetching ? "Actualizando…" : "Actualizar CRM"}</button>
        </div>
        {error && <p role="alert" className="report-error">No se pudo actualizar el CRM: {error.message}</p>}
        <div className="reports-kpis">{cards.map(([label, value]) => <article key={label}><span>{label}</span><strong>{show(value)}</strong></article>)}</div>
        <div className="reports-breakdown">
          <p><strong>Solicitados:</strong> {show(count("pendiente"))}</p>
          <p><strong>Coordinados:</strong> {show(count("coordinado"))}</p>
          <p><strong>Éxito entre servicios con resultado:</strong> {waiting || error || !(done + failed) ? "Sin datos suficientes" : `${Math.round((done / (done + failed)) * 100)}%`}</p>
        </div>
      </section>
    </section>
  );
}
