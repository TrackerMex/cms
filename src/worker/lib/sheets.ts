// Sincronización de una unidad con la hoja "Plan Detallado CL" (misma asignación de celdas que el CRM anterior).
// Credenciales: secreto CUSTOM_LAB_SHEETS_ACCOUNT con el JSON de una cuenta de servicio de Google
// que tenga permiso de edición en la hoja. El token se firma aquí (RS256) con WebCrypto; no hay dependencias.

export const SPREADSHEET_ID = "1kbWPfUQvTWKsGYJzGZOigZDzitmlK39ViID4jt1n828";
const TAB = "'Plan Detallado CL'!";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

const TECHNICAL_TERMS = new Set(["AMP", "AT", "MT", "CVT", "DSG", "GPS", "SUV", "ABS", "BMW", "GAC", "MG", "RAM", "BYD", "GMC", "JAC", "FAW"]);

export function sheetTitleCase(value: string | null | undefined) {
  return (value ?? "").trim().replace(/[\p{L}\p{N}]+(?:[./-][\p{L}\p{N}]+)*/gu, (word) => {
    const upper = word.toLocaleUpperCase("es-MX");
    if (TECHNICAL_TERMS.has(upper) || /[0-9/]/.test(word)) return upper;
    return word.charAt(0).toLocaleUpperCase("es-MX") + word.slice(1).toLocaleLowerCase("es-MX");
  });
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let cached: { token: string; expires: number; email: string } | null = null;

async function accessToken(secret: string) {
  const account = JSON.parse(secret) as { client_email?: string; private_key?: string };
  if (!account.client_email || !account.private_key) throw new Error("Cuenta de servicio incompleta");
  if (cached && cached.email === account.client_email && cached.expires > Date.now() + 60_000) return cached.token;
  const pem = account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), (ch) => ch.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const enc = new TextEncoder();
  const json = (v: object) => base64url(enc.encode(JSON.stringify(v)));
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${json({ alg: "RS256", typ: "JWT" })}.${json({
    iss: account.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: TOKEN_URL, iat: now, exp: now + 3600,
  })}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(unsigned)));
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64url(signature)}` }),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!res.ok || !data.access_token) throw new Error("Google no entregó el token");
  cached = { token: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000, email: account.client_email };
  return data.access_token;
}

export type SheetUnit = { brand: string; model: string; version: string; year: number; plates: string; vin: string; fuel: string; termMonths: number };
export type SheetService = { folio: string; appointmentDate: string | null; clientName: string; commercialName: string };

export function sheetData(row: number, service: SheetService, unit: SheetUnit, fuelLabel: string) {
  const appointment = Date.parse(`${service.appointmentDate ?? ""}T00:00:00Z`);
  const serial = (appointment - Date.UTC(1899, 11, 30)) / 86_400_000; // fecha serial de Google Sheets
  const wroteAppointmentDate = Number.isFinite(serial);
  const data = [
    ...(wroteAppointmentDate ? [{ range: `${TAB}A${row}`, values: [[serial]] }] : []),
    { range: `${TAB}F${row}`, values: [[service.folio]] },
    { range: `${TAB}H${row}:K${row}`, values: [[sheetTitleCase(unit.brand), sheetTitleCase([unit.model, unit.version].filter(Boolean).join(" ")), unit.year, unit.plates.trim().toUpperCase() || "Sin placas"]] },
    { range: `${TAB}M${row}`, values: [[unit.vin]] },
    { range: `${TAB}N${row}:P${row}`, values: [[sheetTitleCase(fuelLabel), sheetTitleCase(service.clientName), unit.termMonths ? `${unit.termMonths} meses` : ""]] },
    { range: `${TAB}AD${row}`, values: [[sheetTitleCase(service.commercialName)]] },
  ];
  return { data, wroteAppointmentDate };
}

export class SheetError extends Error {
  constructor(public status: 422 | 502 | 503, message: string) { super(message); }
}

export async function writeRow(secret: string | undefined, data: ReturnType<typeof sheetData>["data"]) {
  if (!secret) throw new SheetError(503, "La sincronización con Google Sheets no está configurada (falta CUSTOM_LAB_SHEETS_ACCOUNT).");
  let res: Response;
  try {
    const token = await accessToken(secret);
    res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption: "RAW", data }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new SheetError(502, "No se pudo conectar con Google. Revisa la fila antes de reintentar.");
  }
  if (res.status === 403) throw new SheetError(502, "La cuenta de Google necesita permiso de edición en la hoja.");
  if (res.status === 400) throw new SheetError(422, "Google rechazó la fila o sus valores. Revisa que la fila exista y se pueda editar.");
  if (!res.ok) throw new SheetError(502, "Google Sheets no confirmó la sincronización. Revisa la fila antes de reintentar.");
  const { totalUpdatedCells } = (await res.json()) as { totalUpdatedCells?: number };
  const expected = data.reduce((n, d) => n + d.values[0]!.length, 0);
  if (totalUpdatedCells !== expected) throw new SheetError(502, "Google Sheets no confirmó todas las celdas. Revisa la fila.");
  return expected;
}
