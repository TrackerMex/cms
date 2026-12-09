import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Service, type Unit } from "../lib/api";

const SHEET_URL = "https://docs.google.com/spreadsheets/d/1kbWPfUQvTWKsGYJzGZOigZDzitmlK39ViID4jt1n828/edit#gid=0&range=A";

/** Escribe los datos de una unidad en una fila de "Plan Detallado CL" (solo usuarios con permiso). */
export function SheetSync({ service, units }: { service: Service; units: Unit[] }) {
  const [row, setRow] = useState("");
  const [unitIndex, setUnitIndex] = useState(0);
  const number = Number(row);
  const valid = Number.isSafeInteger(number) && number >= 3 && number <= 1_000_000;
  const sync = useMutation({
    mutationFn: () => api<{ row: number; wroteAppointmentDate: boolean }>(`/services/${service.id}/sheet`, { method: "POST", body: { row: number, unitIndex } }),
  });

  function submit() {
    if (!valid || sync.isPending) return;
    if (!confirm(`¿Escribir los datos de esta unidad en la fila ${number} de Plan Detallado CL? Se reemplazarán los valores de F, H–K, M–P y AD, y de A si hay fecha de cita.`)) return;
    sync.mutate();
  }

  return (
    <div className="sheet-row-copy">
      <strong>Sincronizar con Google Sheets</strong>
      <div className="sheet-row-inputs">
        <label>Fila de destino<input type="number" min={3} max={1_000_000} step={1} value={row} disabled={sync.isPending}
          onChange={(e) => { setRow(e.target.value); sync.reset(); }} /></label>
        {units.length > 1 && (
          <label>Unidad<select value={unitIndex} disabled={sync.isPending} onChange={(e) => { setUnitIndex(Number(e.target.value)); sync.reset(); }}>
            {units.map((u, i) => <option key={u.id} value={i}>Unidad {i + 1} · {u.vin}</option>)}
          </select></label>
        )}
        <button type="button" className="share-copy" disabled={!valid || sync.isPending} onClick={submit}>{sync.isPending ? "Sincronizando…" : "Sincronizar"}</button>
      </div>
      <p role="status">{sync.isSuccess ? `Fila ${sync.data.row} sincronizada.${sync.data.wroteAppointmentDate ? "" : " Sin fecha de cita. Se conservó la columna A."}` : sync.error?.message ?? ""}</p>
      {sync.isSuccess && <a href={SHEET_URL + sync.data.row} target="_blank" rel="noopener noreferrer">Ver fila en Google Sheets ↗</a>}
    </div>
  );
}
