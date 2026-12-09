import { useEffect, useRef, useState } from "react";

export type ColumnKey = "date" | "unit" | "type" | "status";
export type ColumnFilterState = Record<ColumnKey, string[] | null>;
export const emptyColumnFilters: ColumnFilterState = { date: null, unit: null, type: null, status: null };
type Option = { value: string; label: string };

const TITLES: Record<ColumnKey, string> = { date: "Fecha de solicitud", unit: "Unidad y folios", type: "Tipo de servicio", status: "Estatus" };
const normalize = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Encabezados con filtro por columna (casillas), igual que el CRM original. */
export function ServiceColumnFilters({ options, filters, onChange }: {
  options: Record<ColumnKey, Option[]>; filters: ColumnFilterState; onChange: (f: ColumnFilterState) => void;
}) {
  const [open, setOpen] = useState<ColumnKey | null>(null);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div className="service-columns column-filter-head" ref={root} onKeyDown={(e) => { if (e.key === "Escape") { setOpen(null); trigger.current?.focus(); } }}>
      {(Object.keys(TITLES) as ColumnKey[]).map((key) => {
        const selected = filters[key];
        const all = options[key];
        const visible = all.filter((o) => normalize(o.label).includes(normalize(query)));
        return (
          <div className={`column-filter column-filter-${key}`} key={key}>
            <button type="button" className={`column-filter-trigger${selected !== null ? " active" : ""}`} aria-label={`Filtrar ${TITLES[key]}`}
              aria-expanded={open === key} aria-controls={`column-filter-${key}`}
              onClick={(e) => { trigger.current = e.currentTarget; setOpen(open === key ? null : key); setQuery(""); }}>
              <span>{TITLES[key]}</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg>
              {selected !== null && <b>{selected.length}</b>}
            </button>
            {open === key && (
              <div className="column-filter-menu" id={`column-filter-${key}`} role="dialog" aria-label={`Filtro: ${TITLES[key]}`}>
                <strong>{TITLES[key]}</strong>
                <input autoFocus type="search" aria-label={`Buscar en ${TITLES[key]}`} placeholder="Buscar opciones…" value={query} onChange={(e) => setQuery(e.target.value)} />
                <div className="column-filter-tools">
                  <button type="button" onClick={() => onChange({ ...filters, [key]: null })}>Seleccionar todo</button>
                  <button type="button" onClick={() => onChange({ ...filters, [key]: [] })}>Desmarcar todo</button>
                </div>
                <div className="column-filter-options">
                  {visible.map((o) => (
                    <label key={o.value}>
                      <input type="checkbox" checked={selected === null || selected.includes(o.value)} onChange={(e) => {
                        const values = selected ?? all.map((x) => x.value);
                        const next = e.target.checked ? [...values, o.value] : values.filter((v) => v !== o.value);
                        onChange({ ...filters, [key]: next.length === all.length ? null : next });
                      }} />
                      <span>{o.label}</span>
                    </label>
                  ))}
                  {!visible.length && <p>No hay opciones que coincidan.</p>}
                </div>
                <button type="button" className="column-filter-done" onClick={() => { setOpen(null); trigger.current?.focus(); }}>Listo</button>
              </div>
            )}
          </div>
        );
      })}
      <span className="column-actions-title">Acciones</span>
    </div>
  );
}
