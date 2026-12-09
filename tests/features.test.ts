import { describe, expect, it } from "vitest";
import { expiryDate, fleetReport, installationReport, parseCampos, parseCsv, parseSheetDate } from "../src/shared/campos";
import { can } from "../src/shared/domain";
import { noteHtml, noteText, validateNote } from "../src/shared/note";
import { sheetData, sheetTitleCase } from "../src/worker/lib/sheets";

const UUID = "0b6f5f4e-8a3c-4d2b-9e1f-123456789abc";

describe("comentarios con formato", () => {
  it("acepta formato permitido y descarta atributos desconocidos", () => {
    const doc = validateNote([{ tag: "b", color: "#573b94", font: "Arial", onclick: "x", children: ["Hola"] }, { image: UUID }]);
    expect(doc).toEqual([{ tag: "b", color: "#573b94", font: "Arial", children: ["Hola"] }, { image: UUID }]);
  });
  it("rechaza etiquetas peligrosas, colores libres e imágenes que no son id", () => {
    expect(() => validateNote([{ tag: "script", children: ["x"] }])).toThrow();
    expect(validateNote([{ tag: "span", color: "red;background:url(x)", children: [] }])).toEqual([{ tag: "span", children: [] }]);
    expect(() => validateNote([{ image: "javascript:alert(1)" }])).toThrow();
    expect(() => validateNote([{ image: "pending:1" }])).toThrow();
  });
  it("escapa el texto al generar HTML", () => {
    const html = noteHtml(["<img src=x onerror=alert(1)>"], (id) => `/f/${id}`);
    expect(html).toBe("&lt;img src=x onerror=alert(1)&gt;");
    expect(noteText([{ tag: "div", children: ["a"] }, { tag: "div", children: ["b"] }])).toBe("a\nb");
  });
});

describe("informe Plan Detallado", () => {
  const csv = [
    "Reporte,,,,,,,",
    "FOLIO,VIN,PLAZO,SERVICIO,ESTATUS,FECHA DE INSTALACION,FECHA DEL SERVICIO,MARCA DE DISPOSITIVO",
    'F1,VIN1,12 meses,Instalación,Realizado,15/01/2026,15/01/2026,Ruptela ECO5',
    'F2,VIN1,12,Desinstalación,REALIZADO,,20/03/2026,"Ruptela, ECO5"',
    "F3,VIN3,24,INSTALACION,REALIZADO,01/02/2026,01/02/2026,Suntech ST4915",
  ].join("\r\n");
  it("parsea CSV con comillas, acentos y fechas dd/mm/aaaa", () => {
    expect(parseCsv('a,"b,""c"""\n1,2')).toEqual([["a", 'b,"c"'], ["1", "2"]]);
    expect(parseSheetDate("31/02/2026")).toBeNull();
    const rows = parseCampos(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ folio: "F1", type: "INSTALACION", status: "REALIZADO", months: 12, date: "2026-01-15" });
  });
  it("calcula flota activa, vigencias e instalaciones por mes", () => {
    const rows = parseCampos(csv);
    const fleet = fleetReport(rows, "2026-04-01");
    expect(fleet.units.map((u) => u.folio)).toEqual(["F3"]); // F1 se desinstaló
    expect(fleet.units[0]!.expiry).toBe("2028-02-01");
    expect(expiryDate("2026-01-31", 1)).toBe("2026-02-28");
    const months = installationReport(rows, 2026);
    expect(months[0]).toMatchObject({ total: 1, fixed: 1, accumulated: 1 });
    expect(months[1]).toMatchObject({ total: 1, portable: 1, accumulated: 2 });
  });
});

describe("Google Sheets", () => {
  it("mantiene en mayúsculas términos técnicos y convierte la fecha a serial", () => {
    expect(sheetTitleCase("NISSAN versa SENSE cvt")).toBe("Nissan Versa Sense CVT");
    const { data, wroteAppointmentDate } = sheetData(10, { folio: "A1", appointmentDate: "2026-01-01", clientName: "JUAN PÉREZ", commercialName: "NISSAN CENTRO" },
      { brand: "nissan", model: "versa", version: "", year: 2024, plates: "", vin: "VIN", fuel: "gasolina", termMonths: 12 }, "Gasolina");
    expect(wroteAppointmentDate).toBe(true);
    expect(data[0]).toEqual({ range: "'Plan Detallado CL'!A10", values: [[46023]] });
    expect(data.find((d) => d.range.endsWith("H10:K10"))!.values[0]).toEqual(["Nissan", "Versa", 2024, "Sin placas"]);
  });
  it("solo usuarios con permiso pueden sincronizar", () => {
    expect(can.syncSheet({ role: "results", canDeleteServices: false, canReopenCompleted: false, canSyncSheet: false })).toBe(false);
    expect(can.syncSheet({ role: "results", canDeleteServices: false, canReopenCompleted: false, canSyncSheet: true })).toBe(true);
  });
  it("la orden de servicio solo se muestra a Custom Lab al terminar", () => {
    const cl = { role: "custom_lab" as const, canDeleteServices: false, canReopenCompleted: false, canSyncSheet: false };
    expect(can.viewAttachment(cl, "order", "coordinado")).toBe(false);
    expect(can.viewAttachment(cl, "order", "realizado")).toBe(true);
    expect(can.viewAttachment({ ...cl, role: "results" }, "order", "coordinado")).toBe(true);
  });
});
