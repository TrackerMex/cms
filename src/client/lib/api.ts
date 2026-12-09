import type {
  AttachmentKind, DeviceBrand, Fuel, LocatorType, Role, ServiceType, Status,
} from "@shared/domain";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError((data as { error?: string }).error ?? "Error de conexión.", response.status);
  return data as T;
}

// ---------- Tipos de respuesta ----------
export type User = {
  id: number; username: string; displayName: string; organization: string; role: Role;
  canDeleteServices: boolean; canReopenCompleted: boolean; canSyncSheet: boolean;
};

export type ServiceSummary = {
  id: number; folio: string; serviceType: ServiceType; status: Status; version: number; agencyName: string; agencyAddress: string; clientName: string;
  trackerFolio: string | null; appointmentDate: string | null; appointmentTime: string | null; technician: string | null;
  coordinationComments: string | null; pendingSince: string; closedAt: string | null; createdAt: string; requestDate: string;
  createdByName: string | null; orders: { id: string; name: string }[];
  firstUnit: { brand: string; model: string; version: string; year: number; vin: string } | null; unitCount: number;
};
export type ServicePage = { services: ServiceSummary[]; nextCursor: number | null };

type TypeStatusCount = { type: ServiceType; status: Status; total: number };
export type ServiceStats = {
  byTypeStatus: TypeStatusCount[]; byStatus: Partial<Record<Status, number>>; pendingLate: number; rescheduledInMonth: number; month: string;
};

export type AgendaItem = {
  id: number; folio: string; serviceType: ServiceType; status: Status; appointmentDate: string | null; appointmentTime: string | null;
  technician: string | null; agencyName: string; agencyAddress: string; municipality: string; resultComments: string | null;
  requestDate: string; day: string; pauseReason: string | null;
  units: { brand: string; model: string; version: string; year: number; vin: string; plates: string; termMonths: number }[];
};

export type Unit = {
  id: number; position: number; brand: string; model: string; version: string; year: number; color: string; vin: string;
  plates: string; fuel: Fuel; termMonths: number; invoiceValue: number;
};

export type Service = {
  id: number; folio: string; serviceType: ServiceType; locatorType: LocatorType; status: Status; version: number; cycle: number;
  agencyId: number | null; commercialName: string; agencyName: string; agencyAddress: string; municipality: string; state: string;
  clientName: string; creditNumber: string; dealerName: string; dealerPhone: string; dealerEmail: string;
  panicButton: boolean | null; gasConversion: boolean | null; deviceBrand: DeviceBrand | null; notes: string; notesDoc: string | null;
  trackerFolio: string | null; appointmentDate: string | null; appointmentTime: string | null; technician: string | null;
  coordinationComments: string | null; coordinationDoc: string | null; coordinatedAt: string | null; resultComments: string | null; closedAt: string | null;
  pendingSince: string; createdAt: string; updatedAt: string; createdByName: string | null;
};

export type ServiceEvent = {
  id: number; cycle: number; type: string; reason: string | null; data: Record<string, unknown> | null;
  createdAt: string; actorName: string | null; actorRole: Role | null;
};

export type Attachment = {
  id: string; cycle: number; kind: AttachmentKind; fileName: string; mimeType: string; size: number; originalSize: number;
  createdAt: string; uploadedBy: number | null; uploaderName: string | null; hasThumb: boolean;
};

export type ServiceDetail = { service: Service; units: Unit[]; events: ServiceEvent[]; attachments: Attachment[] };

export type Agency = { id: number; commercialName: string; agencyName: string; address: string; municipality: string; state: string };

export type Notification = { id: number; serviceId: number; title: string; message: string; readAt: string | null; createdAt: string };

type Count = TypeStatusCount;
export type ReportSummary = {
  today: string; month: string;
  byTypeStatus: Count[]; todayByTypeStatus: Count[];
  upcoming: number; firstUpcoming: string | null; pendingResults: number; closedThisMonth: number; rescheduledInMonth: number;
  requestedToday: number; requestedThisMonth: number; requestedWeek: number;
};
