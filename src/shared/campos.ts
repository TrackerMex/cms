// Informe "Plan Detallado Custom Lab": se lee la hoja publicada como CSV (sin credenciales).
// Lógica portada del CRM anterior (campos-report.ts), con tipos y nombres más claros.

export const CAMPOS_SOURCE =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vTphTYqNVSiYVEuoiDv2DQSK1sY3CsB9CxTiqCvL3ED6fXgHmf2fn-qYxPl6P8FJBv_XlTvifUDLWHf/pub?gid=0&single=true&output=csv";

export type CamposRow = {
  row: number; unitName: string; folio: string; date: string | null; scheduledTime: string; arrivalTime: string; technician: string;
  vin: string; brand: string; model: string; year: string; plates: string; fuel: string; months: number | null;
  type: string; status: string; installed: string | null; device: string; block: string; agency: string;
};

export const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
const compact = (s: string) => normalize(s).replace(/\s+/g, " ");

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (c === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("CSV incompleto.");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseSheetDate(s: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const [d, mo, y] = [+m[1]!, +m[2]!, +m[3]!];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

export function parseCampos(text: string): CamposRow[] {
  const csv = parseCsv(text.replace(/^﻿/, ""));
  const head = csv.findIndex((r) => r.some((c) => normalize(c) === "FOLIO") && r.some((c) => normalize(c) === "FECHA DE INSTALACION"));
  if (head < 0) throw new Error("La publicación no contiene los encabezados de Custom Lab.");
  const headers = csv[head]!.map(normalize);
  for (const key of ["FOLIO", "VIN", "PLAZO", "SERVICIO", "ESTATUS", "FECHA DE INSTALACION"])
    if (!headers.includes(key)) throw new Error(`Falta la columna ${key}.`);
  return csv.slice(head + 1).map((r, index) => {
    const get = (key: string) => String(r[headers.indexOf(key)] ?? "").trim();
    const term = /^(\d+)\s*(?:meses?|months?)?$/i.exec(get("PLAZO"));
    const months = term && +term[1]! > 0 && +term[1]! <= 1200 ? +term[1]! : null;
    return {
      row: head + index + 2, folio: get("FOLIO"), unitName: get("NOMBRE DE LA UNIDAD"),
      date: parseSheetDate(get("FECHA DEL SERVICIO") || get("FECHA")), scheduledTime: get("HORA DEL SERVICIO"),
      arrivalTime: get("HORA DE LLEGADA"), technician: get("TECNICO"), vin: normalize(get("VIN")), brand: get("MARCA"),
      model: get("MODELO"), year: get("ANO"), plates: get("PLACA"), fuel: get("COMBUSTIBLE"), months,
      type: normalize(get("SERVICIO")), status: compact(get("ESTATUS")), installed: parseSheetDate(get("FECHA DE INSTALACION")),
      device: get("MARCA DE DISPOSITIVO"), block: get("BLOQUEO DE MOTOR"), agency: get("CEDE"),
    };
  }).filter((r) => r.folio || r.vin);
}

/** Solo servicios con dispositivos de Tracker (descarta "DISPOSITIVO AJENO"). */
export const trackerRows = (rows: CamposRow[]) => rows.filter((r) => compact(r.device) !== "DISPOSITIVO AJENO");

export function expiryDate(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

export type FleetUnit = CamposRow & { expiry: string | null; days: number | null };

/** Flota activa: instalaciones/reinstalaciones realizadas menos desinstalaciones, con su vigencia. */
export function fleetReport(rows: CamposRow[], today: string) {
  const active = new Map<string, CamposRow>();
  const ordered = [...rows].sort((a, b) => (a.date || a.installed || "9999").localeCompare(b.date || b.installed || "9999") || a.row - b.row);
  for (const r of ordered) {
    if (r.status !== "REALIZADO") continue;
    const when = r.date || r.installed;
    if (when && when > today) continue;
    const key = r.vin && r.vin !== "NO APLICA" ? r.vin : `fila-${r.row}`;
    if (r.type === "DESINSTALACION") active.delete(key);
    else if (r.type === "INSTALACION" || r.type === "REINSTALACION") active.set(key, r);
  }
  const units: FleetUnit[] = [...active.values()].map((r) => {
    const expiry = r.installed && r.installed <= today && r.months ? expiryDate(r.installed, r.months) : null;
    const days = expiry ? Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
    return { ...r, expiry, days };
  }).sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity));
  const n = (f: (d: number | null) => boolean) => units.filter((u) => f(u.days)).length;
  return {
    units,
    expired: n((d) => d !== null && d < 0), dueToday: n((d) => d === 0), due30: n((d) => d !== null && d >= 1 && d <= 30),
    due90: n((d) => d !== null && d > 30 && d <= 90), valid: n((d) => d !== null && d > 90), unknown: n((d) => d === null),
  };
}

export type FleetFilter = "all" | "expired" | "today" | "due30" | "due90" | "valid" | "unknown";
export function fleetMatches(d: number | null, f: FleetFilter) {
  switch (f) {
    case "all": return true;
    case "expired": return d !== null && d < 0;
    case "today": return d === 0;
    case "due30": return d !== null && d >= 1 && d <= 30;
    case "due90": return d !== null && d >= 31 && d <= 90;
    case "valid": return d !== null && d > 90;
    case "unknown": return d === null;
  }
}

export function distribution(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const raw of values) { const key = raw.trim() || "Sin dato"; counts.set(key, (counts.get(key) ?? 0) + 1); }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function completedServiceDistribution(rows: CamposRow[]): [string, number][] {
  const types: [string, string][] = [["INSTALACION", "Instalaciones realizadas"], ["DESINSTALACION", "Desinstalaciones realizadas"], ["REINSTALACION", "Reinstalaciones realizadas"], ["REVISION", "Revisiones realizadas"]];
  const values: [string, number][] = types.map(([t, label]) => [label, rows.filter((r) => r.type === t && r.status === "REALIZADO").length]);
  const otherDone = rows.filter((r) => r.status === "REALIZADO" && !types.some(([t]) => t === r.type)).length;
  if (otherDone) values.push(["Otros servicios realizados", otherDone]);
  values.push(["Servicios no realizados", rows.filter((r) => r.status === "NO REALIZADO").length]);
  const other = rows.filter((r) => r.status !== "REALIZADO" && r.status !== "NO REALIZADO").length;
  if (other) values.push(["Otros resultados / sin resultado", other]);
  return values;
}

export function completedAttributeDistribution(rows: CamposRow[], attribute: "fuel" | "block" | "brand" | "device") {
  return distribution(rows.filter((r) => r.status === "REALIZADO")
    .map((r) => (attribute === "block" && normalize(r.block) === "NO APLICA" ? "Sin bloqueo de motor" : r[attribute])));
}

export function deviceCategory(device: string): "fixed" | "portable" | "unknown" {
  const key = compact(device);
  if (["RUPTELA ECO5 LITE", "RUPTELA ECO5"].includes(key)) return "fixed";
  if (["SUNTECH ST4915", "KINGWO NT27D", "KINGWO NT08E"].includes(key)) return "portable";
  return "unknown";
}

/** GPS instalados por mes, acumulado y unidades únicas (por nombre de unidad o VIN). */
export function installationReport(rows: CamposRow[], year: number) {
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`, fixed: 0, portable: 0, unknown: 0, total: 0, accumulated: 0, units: 0,
  }));
  const unitKeys = months.map(() => new Set<string>());
  for (const r of rows) {
    if (r.type !== "INSTALACION" || r.status !== "REALIZADO" || !r.date || Number(r.date.slice(0, 4)) !== year) continue;
    const i = Number(r.date.slice(5, 7)) - 1;
    const month = months[i];
    if (!month) continue;
    month[deviceCategory(r.device)]++;
    month.total++;
    const name = compact(r.unitName).replace(/(?:\s+|\s*[-–]\s*)2R$/, "").trim();
    unitKeys[i]!.add(name ? `name:${name}` : r.vin && r.vin !== "NO APLICA" ? `vin:${r.vin}` : `row:${r.row}`);
  }
  let accumulated = 0;
  months.forEach((m, i) => { accumulated += m.total; m.accumulated = accumulated; m.units = unitKeys[i]!.size; });
  return months;
}

function minutesOf(value: string) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?\s*m\.?)?$/i.exec(value.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (minute > 59 || (m[3] && Number(m[3]) > 59)) return null;
  if (m[4]) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (/^p/i.test(m[4]) ? 12 : 0); }
  else if (hour > 23) return null;
  return hour * 60 + minute;
}
export const hasArrivalTime = (v: string) => minutesOf(v) !== null;

export function dailyServices(rows: CamposRow[], today: string) {
  return rows.filter((r) => r.date === today)
    .sort((a, b) => (minutesOf(a.scheduledTime) ?? 9999) - (minutesOf(b.scheduledTime) ?? 9999) || a.row - b.row);
}

export function outcomeByType(rows: CamposRow[]) {
  const groups = [["INSTALACION", "Instalaciones"], ["DESINSTALACION", "Desinstalaciones"], ["REVISION", "Revisiones"], ["REINSTALACION", "Reinstalaciones"]]
    .map(([key, label]) => ({ key: key!, label: label!, total: 0, done: 0, failed: 0, pending: 0, inProgress: 0 }));
  for (const r of rows) {
    let g = groups.find((x) => x.key === r.type);
    if (!g) { g = { key: r.type, label: r.type || "Otros servicios", total: 0, done: 0, failed: 0, pending: 0, inProgress: 0 }; groups.push(g); }
    g.total++;
    if (r.status === "REALIZADO") g.done++;
    else if (r.status === "NO REALIZADO") g.failed++;
    else if (r.status === "EN PROCESO") g.inProgress++;
    else g.pending++;
  }
  return groups.filter((g, i) => i < 3 || g.total > 0);
}
