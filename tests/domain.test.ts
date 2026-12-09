import { describe, expect, it } from "vitest";
import { attentionLevel, attentionStart } from "../src/shared/attention";
import { can, type Actor } from "../src/shared/domain";
import { coordinateSchema, resultSchema, serviceSchema } from "../src/shared/schemas";
import { hashPassword, verifyPassword } from "../src/worker/lib/password";

const actor = (role: Actor["role"], extra: Partial<Actor> = {}): Actor => ({ role, canDeleteServices: false, canReopenCompleted: false, canSyncSheet: false, ...extra });

describe("permisos por rol y estatus", () => {
  it("solo Custom Lab crea y edita solicitudes no terminadas", () => {
    expect(can.createService(actor("custom_lab"))).toBe(true);
    expect(can.createService(actor("tracker"))).toBe(false);
    expect(can.editService(actor("custom_lab"), "coordinado")).toBe(true);
    expect(can.editService(actor("custom_lab"), "realizado")).toBe(false);
  });

  it("Tracker no coordina servicios pausados ni terminados", () => {
    expect(can.coordinate(actor("tracker"), "pendiente")).toBe(true);
    expect(can.coordinate(actor("tracker"), "pausado")).toBe(false);
    expect(can.coordinate(actor("tracker"), "no_realizado")).toBe(false);
    expect(can.reschedule(actor("tracker"), "pendiente")).toBe(false);
    expect(can.reschedule(actor("tracker"), "coordinado")).toBe(true);
  });

  it("Resultados registra solo con cita y puede corregir", () => {
    expect(can.recordResult(actor("results"), "pendiente")).toBe(false);
    expect(can.recordResult(actor("results"), "reagendado")).toBe(true);
    expect(can.recordResult(actor("results"), "realizado")).toBe(true);
    expect(can.recordResult(actor("tracker"), "coordinado")).toBe(false);
  });

  it("reabrir un folio realizado requiere permiso explícito", () => {
    expect(can.reopen(actor("results"), "no_realizado")).toBe(true);
    expect(can.reopen(actor("results"), "realizado")).toBe(false);
    expect(can.reopen(actor("results", { canReopenCompleted: true }), "realizado")).toBe(true);
    expect(can.reopen(actor("results"), "coordinado")).toBe(false);
  });

  it("archivos: cada rol sube a su sección", () => {
    expect(can.uploadAttachment(actor("custom_lab"), "request", "pendiente")).toBe(true);
    expect(can.uploadAttachment(actor("custom_lab"), "order", "pendiente")).toBe(false);
    expect(can.uploadAttachment(actor("results"), "order", "realizado")).toBe(true);
    expect(can.uploadAttachment(actor("tracker"), "evidence", "coordinado")).toBe(true);
    expect(can.uploadAttachment(actor("viewer"), "evidence", "coordinado")).toBe(false);
  });
});

describe("validación de solicitudes", () => {
  const unit = { brand: "Nissan", model: "Versa", year: 2025, color: "Blanco", vin: "3n1cn8ae5sl123456", fuel: "gasolina", termMonths: 36, invoiceValue: "350,000".replace(",", "") };
  const base = { folio: "A1", serviceType: "instalacion", locatorType: "normal", agencyId: 3, dealerName: "Juan", dealerPhone: "(222) 123-4567", units: [unit] };

  it("normaliza VIN, teléfono y correo", () => {
    const r = serviceSchema.parse({ ...base, dealerEmail: "Juan@Agencia.MX" });
    expect(r.units[0]!.vin).toBe("3N1CN8AE5SL123456");
    expect(r.dealerPhone).toBe("2221234567");
    expect(r.dealerEmail).toBe("juan@agencia.mx");
  });

  it("rechaza VIN repetido, VIN inválido y agencia manual incompleta", () => {
    expect(serviceSchema.safeParse({ ...base, units: [unit, unit] }).success).toBe(false);
    expect(serviceSchema.safeParse({ ...base, units: [{ ...unit, vin: "123" }] }).success).toBe(false);
    expect(serviceSchema.safeParse({ ...base, agencyId: null, agencyName: "X" }).success).toBe(false);
  });

  it("coordinar exige fecha/hora válidas; cancelar exige folio (el motivo se valida en la ruta)", () => {
    expect(coordinateSchema.safeParse({ action: "coordinar", version: 0, trackerFolio: "T", appointmentDate: "2026-02-30", appointmentTime: "10:00", technician: "P" }).success).toBe(false);
    expect(coordinateSchema.safeParse({ action: "cancelado", version: 0, trackerFolio: "" }).success).toBe(false);
    expect(coordinateSchema.safeParse({ action: "en_proceso", version: 0, trackerFolio: "T" }).success).toBe(true);
  });

  it("no realizado exige motivo", () => {
    expect(resultSchema.safeParse({ version: 1, result: "no_realizado", comments: "" }).success).toBe(false);
    expect(resultSchema.safeParse({ version: 1, result: "realizado" }).success).toBe(true);
  });
});

describe("tiempo de atención en horario laboral", () => {
  const cdmx = (s: string) => Date.parse(`${s}-06:00`);

  it("dentro de horario cuenta desde la llegada", () => {
    const t = cdmx("2026-12-08T10:00:00"); // martes
    expect(attentionStart(t)).toBe(t);
  });

  it("fuera de horario empieza a las 08:00 del siguiente día hábil", () => {
    expect(attentionStart(cdmx("2026-12-08T19:30:00"))).toBe(cdmx("2026-12-09T08:00:00"));
    expect(attentionStart(cdmx("2026-12-12T20:00:00"))).toBe(cdmx("2026-12-14T08:00:00")); // sábado noche → lunes
    expect(attentionStart(cdmx("2026-12-13T12:00:00"))).toBe(cdmx("2026-12-14T08:00:00")); // domingo → lunes
  });

  it("umbrales 31 / 61 / 120 minutos", () => {
    expect(attentionLevel(0, 30 * 60_000).threshold).toBeNull();
    expect(attentionLevel(0, 45 * 60_000)).toMatchObject({ threshold: 31, tone: "yellow" });
    expect(attentionLevel(0, 90 * 60_000)).toMatchObject({ threshold: 61, tone: "red" });
    expect(attentionLevel(0, 200 * 60_000).threshold).toBe(120);
  });
});

describe("contraseñas", () => {
  it("hash PBKDF2 verifica y rechaza", async () => {
    const hash = await hashPassword("secreta-123");
    expect(hash).toMatch(/^pbkdf2\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(await verifyPassword("secreta-123", hash)).toBe(true);
    expect(await verifyPassword("otra", hash)).toBe(false);
    expect(await verifyPassword("x", "basura")).toBe(false);
  });
});
