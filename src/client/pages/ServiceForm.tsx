import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useParams, useSearch } from "wouter";
import { can, FUELS, isFinished, LOCATOR_TYPES, mexicoDate, MAX_UNITS_PER_SERVICE, SERVICE_TYPES, STANDARD_TERMS } from "@shared/domain";
import { noteFromText } from "@shared/note";
import { firstError, serviceSchema } from "@shared/schemas";
import { ServiceFiles } from "../components/Attachments";
import { NoteEditor, NoteView, type NoteEditorHandle } from "../components/NoteEditor";
import { requestDateOf } from "../components/RequestDetails";
import { api, type Agency, type Attachment, type Service, type ServiceDetail, type Unit } from "../lib/api";
import { mxStamp } from "../lib/labels";
import { actorOf, useUser } from "../lib/session";

const Field = ({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) => (
  <label className={wide ? "field wide" : "field"}><span>{label}</span>{children}</label>
);
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const byName = new Intl.Collator("es-MX", { sensitivity: "base" });

/** "Agendar nuevo servicio" / "Editar servicio" con las secciones 01–05 del CRM original. */
export default function ServiceFormPage() {
  const params = useParams<{ id?: string }>();
  const editingId = params.id ? Number(params.id) : null;
  const detail = useQuery({ queryKey: ["service", editingId], queryFn: () => api<ServiceDetail>(`/services/${editingId}`), enabled: editingId !== null });
  const agencies = useQuery({ queryKey: ["agencies"], queryFn: () => api<{ agencies: Agency[] }>("/agencies"), staleTime: 3600_000 });

  if (editingId && detail.isPending) return <section className="form-wrap"><p className="report-loading">Cargando servicio…</p></section>;
  if (detail.error) return <section className="form-wrap"><p className="report-error">{detail.error.message}</p></section>;
  return <Form key={editingId ?? "new"} service={detail.data?.service} units={detail.data?.units}
    attachments={detail.data?.attachments ?? []} agencies={agencies.data?.agencies ?? []} />;
}

function Form({ service, units: initialUnits, attachments, agencies }: { service?: Service; units?: Unit[]; attachments: Attachment[]; agencies: Agency[] }) {
  const user = useUser();
  const actor = actorOf(user);
  const [, navigate] = useLocation();
  const justSaved = new URLSearchParams(useSearch()).get("guardado");
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<"created" | "updated" | null>(justSaved === "1" ? "created" : null);
  const [fileBusy, setFileBusy] = useState(false);
  const notes = useRef<NoteEditorHandle>(null);
  const readOnly = Boolean(service && !can.editService(actor, service.status));
  const finished = service ? isFinished(service.status) : false;

  const save = useMutation({
    mutationFn: (body: unknown) => service
      ? api<{ service: Service }>(`/services/${service.id}`, { method: "PUT", body })
      : api<{ service: Service }>("/services", { method: "POST", body }),
    onSuccess: ({ service: result }) => {
      void queryClient.invalidateQueries({ queryKey: ["services"] });
      void queryClient.invalidateQueries({ queryKey: ["service", result.id] });
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (service) setSaved("updated");
      else navigate(`/servicios/${result.id}/editar?guardado=1`); // ya con id: se pueden adjuntar documentos
    },
    onError: (e) => { setError(e.message); window.scrollTo({ top: 0, behavior: "smooth" }); },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;
    const f = new FormData(event.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const yesNo = (k: string) => (get(k) === "Sí" ? true : get(k) === "No" ? false : null);
    const agency = get("commercialName");
    const manual = agency === "OTRO";
    let notesDoc;
    try { notesDoc = notes.current?.read() ?? []; } catch (e) { return setError(e instanceof Error ? e.message : "Revisa el comentario."); }
    const units = [];
    for (let i = 0; f.has(`units[${i}].vin`); i++) {
      const u = (k: string) => get(`units[${i}].${k}`);
      units.push({
        brand: u("brand"), model: u("model"), version: "", year: u("year"), color: u("color"), vin: u("vin"), plates: u("plates"),
        fuel: u("fuel"), termMonths: u("termMonths"), invoiceValue: u("invoiceValue").replaceAll(",", ""),
      });
    }
    const payload = {
      folio: get("folio"), serviceType: get("serviceType"), locatorType: get("locatorType"),
      agencyId: manual || !agency ? null : Number(agency),
      agencyName: manual ? get("agencyName") : "", agencyAddress: manual ? get("agencyAddress") : "",
      municipality: manual ? get("municipality") : "", state: manual ? get("state") : "",
      clientName: get("clientName"), creditNumber: get("creditNumber"),
      dealerName: get("dealerName"), dealerPhone: get("dealerPhone"), dealerEmail: get("dealerEmail"),
      panicButton: yesNo("panicButton"), gasConversion: yesNo("gasConversion"),
      deviceBrand: service?.deviceBrand ?? null, notesDoc, units,
    };
    const check = serviceSchema.safeParse(payload); // misma validación que el servidor
    if (!check.success) { setError(firstError(check.error)); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    setError("");
    setSaved(null);
    save.mutate(service ? { ...payload, version: service.version } : payload);
  }

  const unitCount = initialUnits?.length ?? 1;
  return (
    <section className="form-wrap">
      {saved && (
        <div className="success"><span>✓</span><div>
          <strong>{saved === "updated" ? "Cambios guardados correctamente" : "Servicio guardado correctamente"}</strong>
          <p>{saved === "updated" ? `El servicio se actualizó a las ${mxStamp(service?.updatedAt ?? Date.now())?.text ?? ""}.`
            : `Se guardaron ${unitCount} unidad(es) bajo el mismo folio. La cita, coordinación y resultado se comparten para toda la solicitud. Ya puedes adjuntar documentos.`}</p>
        </div><button onClick={() => setSaved(null)}>×</button></div>
      )}
      {error && <div className="form-error"><strong>No se pudo completar la operación</strong><p>{error}</p><button onClick={() => setError("")}>×</button></div>}
      <div className="form-intro">
        <div>
          <button className="back" onClick={() => navigate("/")}>← Volver</button>
          <p>{service ? readOnly ? finished ? `Folio ${service.folio} terminado. La información es de solo consulta.` : `Folio ${service.folio}. Consulta de solo lectura.` : `Corrige la información del folio ${service.folio}.` : "Completa la información para registrar el servicio."}</p>
        </div>
        <div className="steps"><span className="done">1</span><i></i><span>2</span><i></i><span>3</span></div>
      </div>
      <form onSubmit={submit}>
        <fieldset className="readonly-fields" disabled={readOnly}>
          <section className="form-card"><div className="section-title"><span>01</span><div><h3>Datos del servicio</h3><p>Información general y programación</p></div></div><div className="form-grid">
            <Field label="Tipo de servicio"><select name="serviceType" required defaultValue={service?.serviceType ?? ""}><option value="" disabled>Selecciona una opción</option>
              {Object.entries(SERVICE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Folio"><input name="folio" defaultValue={service?.folio ?? ""} placeholder="Ej. FC-260716-01" required maxLength={40} /></Field>
            <Field label="Fecha de solicitud"><input type="date" value={service ? requestDateOf(service) : mexicoDate()} readOnly aria-describedby="request-date-help" />
              <small id="request-date-help" className="muted">{service ? "Fecha original de la solicitud" : "Automática al registrar · Ciudad de México"}</small></Field>
            <Field label="Hora de registro"><div className="automatic-time"><span>◷</span><div>
              <strong>{service ? "Se conserva el registro" : "Automática al agendar"}</strong>
              <small>{service ? "Los cambios tendrán hora de actualización" : "Se guardará la hora exacta al confirmar"}</small>
            </div></div></Field>
          </div></section>

          <VehicleUnits initial={initialUnits} readOnly={readOnly} />

          <section className="form-card"><div className="section-title"><span>03</span><div><h3>Lugar y contacto</h3><p>Dónde se realizará el servicio</p></div></div>
            <div className="form-grid">
              <Field label="Nombre del cliente"><input name="clientName" defaultValue={service?.clientName ?? ""} placeholder="Nombre completo del cliente" /></Field>
              <Field label="Número de crédito"><input name="creditNumber" type="text" defaultValue={service?.creditNumber ?? ""} placeholder="Número de crédito" /></Field>
            </div>
            <DealershipFields service={service} agencies={agencies} />
            <div className="form-grid">
              <Field label="Nombre del Dealer"><input name="dealerName" defaultValue={service?.dealerName ?? ""} placeholder="Nombre completo" required /></Field>
              <Field label="Teléfono"><input name="dealerPhone" type="tel" inputMode="numeric" maxLength={10} pattern="[0-9]{10}" title="Ingresa un teléfono de 10 dígitos"
                onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/[^0-9]/g, "").slice(0, 10); }}
                defaultValue={service?.dealerPhone.replace(/[^0-9]/g, "") ?? ""} placeholder="5500000000" required /></Field>
              <Field label="Correo electrónico (opcional)"><input name="dealerEmail" type="email" defaultValue={service?.dealerEmail ?? ""} placeholder="correo@ejemplo.com" /></Field>
            </div>
          </section>

          <section className="form-card"><div className="section-title"><span>04</span><div><h3>Configuración GPS</h3><p>Proveedor y tipo de equipo</p></div></div><div className="form-grid">
            <Field label="Proveedor de GPS"><select name="gpsProvider"><option>Tracker GPS</option></select></Field>
            <Field label="Tipo de localizador"><select name="locatorType" required defaultValue={service?.locatorType ?? ""}><option value="" disabled>Selecciona</option>
              {Object.entries(LOCATOR_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Botón de pánico"><YesNo name="panicButton" value={service ? service.panicButton : false} editing={Boolean(service)} /></Field>
            <Field label="Conversión a gas"><YesNo name="gasConversion" value={service ? service.gasConversion : false} editing={Boolean(service)} /></Field>
          </div></section>

          {(user.role === "custom_lab" || service?.notes || service?.notesDoc) && (
            <section className="form-card">
              <div className="section-title"><span>05</span><div><h3>Comentarios</h3></div></div>
              {user.role === "custom_lab" && !readOnly
                ? <NoteEditor ref={notes} serviceId={service?.id ?? null} initial={service?.notesDoc ?? noteFromText(service?.notes)} label="Comentarios opcionales" />
                : service && <NoteView raw={service.notesDoc} fallback={service.notes || "Sin comentarios"} />}
            </section>
          )}
        </fieldset>
        {service && (
          <>
            <ServiceFiles service={service} attachments={attachments} kind="request" editable onBusy={setFileBusy} />
            <ServiceFiles service={service} attachments={attachments} kind="order" />
          </>
        )}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={() => navigate("/")}>{readOnly ? "Volver" : "Cancelar"}</button>
          {!readOnly && <button type="submit" className="primary" disabled={save.isPending || fileBusy}>{save.isPending ? "Guardando…" : service ? "Guardar cambios →" : "Agendar servicio →"}</button>}
        </div>
      </form>
    </section>
  );
}

function YesNo({ name, value, editing }: { name: string; value: boolean | null; editing: boolean }) {
  return (
    <select name={name} defaultValue={value === true ? "Sí" : value === false ? "No" : ""}>
      {editing && value === null && <option value="">Sin especificar</option>}
      <option value="Sí">Sí</option><option value="No">No</option>
    </select>
  );
}

/** 02 · Unidades del folio (1 a 15), mismo markup que VehicleUnits del CRM original. */
function VehicleUnits({ initial, readOnly }: { initial?: Unit[]; readOnly: boolean }) {
  const original = initial ?? [];
  const next = useRef(Math.max(1, original.length));
  const [keys, setKeys] = useState(() => Array.from({ length: Math.max(1, original.length) }, (_, i) => i));
  return (
    <section className="form-card">
      <div className="section-title"><span>02</span><div><h3>Unidades del folio</h3><p>Agrega de 1 a {MAX_UNITS_PER_SERVICE} unidades. Todas comparten cita, técnico y resultado del servicio.</p></div></div>
      {keys.map((key, index) => <UnitCard key={key} index={index} unit={original[key]} readOnly={readOnly}
        onRemove={keys.length > 1 ? () => setKeys((all) => all.filter((k) => k !== key)) : undefined} />)}
      {!readOnly && (
        <div className="vehicle-unit-add">
          <button type="button" className="secondary" disabled={keys.length >= MAX_UNITS_PER_SERVICE} onClick={() => setKeys((all) => [...all, next.current++])}>＋ Agregar unidad</button>
          <span>{keys.length} de {MAX_UNITS_PER_SERVICE} unidades</span>
        </div>
      )}
    </section>
  );
}

function UnitCard({ unit, index, onRemove, readOnly }: { unit?: Unit; index: number; onRemove?: () => void; readOnly: boolean }) {
  const standard = (STANDARD_TERMS as readonly number[]).includes(unit?.termMonths ?? 0);
  const [term, setTerm] = useState(unit ? (standard ? String(unit.termMonths) : "other") : "");
  const name = (field: string) => `units[${index}].${field}`;
  const upper = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget, start = input.selectionStart;
    input.value = input.value.toUpperCase();
    if (start !== null) input.setSelectionRange(start, start);
  };
  return (
    <section className="vehicle-unit">
      <div className="vehicle-unit-heading"><h4>Unidad {index + 1}</h4>{unit?.id && <small>Folio compartido · Registro #{unit.id}</small>}
        {onRemove && !readOnly && <button type="button" className="vehicle-remove" onClick={onRemove}>Quitar unidad</button>}</div>
      <div className="form-grid three">
        <label className="field"><span>Marca</span><input name={name("brand")} defaultValue={unit?.brand ?? ""} placeholder="Ej. Toyota" required /></label>
        <label className="field wide"><span>Modelo y versión</span><input name={name("model")} defaultValue={unit ? [unit.model, unit.version].filter(Boolean).join(" ") : ""} placeholder="Ej. Hilux Doble Cabina" required /></label>
        <label className="field"><span>Año</span><input name={name("year")} type="number" min="1980" max="2100" defaultValue={unit?.year ?? ""} placeholder="2026" required /></label>
        <label className="field"><span>Color</span><input name={name("color")} defaultValue={unit?.color ?? ""} placeholder="Ej. Blanco" required /></label>
        <label className="field"><span>Combustible</span><select name={name("fuel")} defaultValue={unit?.fuel ?? ""} required><option value="" disabled>Selecciona</option>
          {Object.entries(FUELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field wide"><span>Serie de la unidad (VIN)</span><input name={name("vin")} autoCapitalize="characters" onChange={upper} defaultValue={unit?.vin ?? ""} minLength={17} maxLength={17} placeholder="17 caracteres" required /></label>
        <label className="field"><span>Placas</span><input name={name("plates")} autoCapitalize="characters" onChange={upper} defaultValue={unit?.plates ?? ""} placeholder="Ej. ABC-123-D" /></label>
        <label className="field"><span>Plazo</span><select name={term === "other" ? name("termOption") : name("termMonths")} value={term} onChange={(e) => setTerm(e.target.value)} required>
          <option value="" disabled>Selecciona</option>{STANDARD_TERMS.map((v) => <option key={v} value={v}>{v} meses</option>)}<option value="other">Otro</option></select></label>
        {term === "other" && <label className="field"><span>Plazo en meses</span><input name={name("termMonths")} type="number" min="1" step="1" defaultValue={unit?.termMonths ?? ""} required /></label>}
        <label className="field"><span>Valor factura (IVA incluido)</span><div className="money"><span>$</span>
          <input name={name("invoiceValue")} inputMode="decimal" defaultValue={unit ? money.format(unit.invoiceValue) : ""} placeholder="0.00" pattern="[0-9]+(?:,[0-9]{3})*(?:[.][0-9]{1,2})?"
            onFocus={(e) => { e.currentTarget.value = e.currentTarget.value.replaceAll(",", ""); }}
            onBlur={(e) => { const raw = e.currentTarget.value.replaceAll(",", ""); if (raw && /^\d+(\.\d{0,2})?$/.test(raw)) e.currentTarget.value = money.format(Number(raw)); }} required /></div></label>
      </div>
    </section>
  );
}

/** Nombre comercial del catálogo o "OTRO" para capturar la ubicación a mano (igual que el CRM original). */
function DealershipFields({ service, agencies }: { service?: Service; agencies: Agency[] }) {
  const [selected, setSelected] = useState(service ? (service.agencyId ? String(service.agencyId) : "OTRO") : "");
  const manualMode = selected === "OTRO";
  const [manual, setManual] = useState({
    agencyName: service && !service.agencyId ? service.agencyName : "", agencyAddress: service && !service.agencyId ? service.agencyAddress : "",
    municipality: service && !service.agencyId ? service.municipality : "", state: service && !service.agencyId ? service.state : "",
  });
  const agency = agencies.find((a) => String(a.id) === selected);
  const location = manualMode ? manual : agency ? { agencyName: agency.agencyName, agencyAddress: agency.address, municipality: agency.municipality, state: agency.state } : null;
  const sorted = [...agencies].sort((a, b) => byName.compare(a.commercialName, b.commercialName));
  const placeholder = manualMode ? "Escribe el dato de la ubicación" : "Se completa al seleccionar";
  const set = (k: keyof typeof manual) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setManual((m) => ({ ...m, [k]: e.target.value }));
  return (
    <div className="form-grid dealership-fields">
      <label className="field wide"><span>Nombre comercial identificado</span>
        <select className={manualMode ? "manual-location-selected" : ""} name="commercialName" value={selected} required onChange={(e) => setSelected(e.target.value)}>
          <option value="" disabled>Selecciona un nombre comercial</option>
          {sorted.map((a) => <option key={a.id} value={a.id}>{a.commercialName}</option>)}
          <option value="OTRO" className="manual-location-option" style={{ color: "#b91c1c", fontWeight: 800 }}>OTRO</option>
        </select>
        {manualMode && <small className="manual-location-hint">Completa manualmente los datos de la ubicación.</small>}
      </label>
      <label className="field"><span>Agencia</span><input name="agencyName" value={location?.agencyName ?? ""} readOnly={!manualMode} required={manualMode} onChange={set("agencyName")} placeholder={placeholder} /></label>
      <label className="field wide"><span>Dirección</span><textarea name="agencyAddress" value={location?.agencyAddress ?? ""} readOnly={!manualMode} required={manualMode} onChange={set("agencyAddress")} rows={2} placeholder={placeholder} /></label>
      <label className="field"><span>Municipio</span><input name="municipality" value={location?.municipality ?? ""} readOnly={!manualMode} required={manualMode} onChange={set("municipality")} placeholder={placeholder} /></label>
      <label className="field"><span>Estado</span><input name="state" value={location?.state ?? ""} readOnly={!manualMode} required={manualMode} onChange={set("state")} placeholder={placeholder} /></label>
    </div>
  );
}
