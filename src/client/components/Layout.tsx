import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { api } from "../lib/api";
import { ROLE_SUBTITLE } from "../lib/labels";
import { useUser } from "../lib/session";
import { NotificationBell } from "./NotificationBell";

const ICON = { strokeWidth: "1.8", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 24 24", focusable: "false" } as const;

/** Título del encabezado según la pantalla (mismos textos que el CRM original). */
function titleFor(path: string, search: URLSearchParams) {
  if (path === "/") return "Panel de servicios";
  if (path === "/servicios") return "Servicios";
  if (path === "/agenda") return "Agenda";
  if (path === "/informes") return "Informes";
  if (path === "/servicios/nuevo") return "Agendar nuevo servicio";
  if (path.endsWith("/editar")) return "Editar servicio";
  if (path.endsWith("/coordinar")) return search.get("modo") === "reagendar" ? "Reagendar servicio" : "Coordinar servicio";
  if (path.endsWith("/resultado")) return "Resultado del servicio";
  if (/^\/servicios\/\d+$/.test(path)) return search.get("ver") ? "Ver servicio" : "Pausa e historial";
  return "Panel de servicios";
}

export function Layout({ children }: { children: ReactNode }) {
  const user = useUser();
  const [location, navigate] = useLocation();
  const search = useSearch();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSuccess: () => { queryClient.clear(); queryClient.setQueryData(["me"], null); },
  });
  const requester = user.role === "custom_lab";
  useEffect(() => { document.documentElement.removeAttribute("data-theme"); }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [location]);

  const go = (path: string) => () => { setMobileNavOpen(false); navigate(path); };
  const servicesActive = location === "/servicios";

  return (
    <div className={`app-shell ${requester ? "firma-theme" : "tracker-theme"}`}>
      <aside className={`sidebar ${mobileNavOpen ? "mobile-open" : ""}`}>
        <div className={`brand brand-logo ${requester ? "firma-brand" : "tracker-brand"}`}>
          <img src={requester ? "/custom-lab-logo.webp" : "/tracker-logo.webp"} alt={requester ? "Custom Lab · Ride Your Style" : "Tracker México GPS"} />
        </div>
        <nav>
          <button className={location === "/" ? "active" : ""} onClick={go("/")}>
            <i aria-hidden="true"><svg {...ICON}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg></i> Inicio
          </button>
          {requester && <button className={location === "/servicios/nuevo" ? "active" : ""} onClick={go("/servicios/nuevo")}><i>＋</i> Nuevo servicio</button>}
          <button className={servicesActive ? "active" : ""} onClick={go("/servicios")}>
            <i aria-hidden="true"><svg {...ICON}><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 11l2 2 4-4m-6 7h8m-8 3h8" /></svg></i> Servicios
          </button>
          <button className={location === "/agenda" ? "active" : ""} onClick={go("/agenda")}>
            <i aria-hidden="true"><svg {...ICON}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18M7.5 14h.01m4.49 0h.01m4.49 0h.01M7.5 17.5h.01m4.49 0h.01m4.49 0h.01" /></svg></i> Agenda
          </button>
          <button className={location === "/informes" ? "active" : ""} onClick={go("/informes")}>
            <i aria-hidden="true"><svg {...ICON}><path d="M3 3v18h18" /><rect x="6" y="14" width="3" height="4" rx=".5" /><rect x="11.5" y="10" width="3" height="8" rx=".5" /><rect x="17" y="5" width="3" height="13" rx=".5" /></svg></i> Informes
          </button>
        </nav>
        {!requester && <img className="tracker-custom-lab-logo" src="/custom-lab-logo.webp" alt="Custom Lab · Ride Your Style" />}
      </aside>
      <main className="workspace">
        <header>
          <button className="mobile-menu" aria-label="Abrir menú" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(!mobileNavOpen)}>☰</button>
          <div className="header-title">
            <p className="eyebrow">{user.organization}</p>
            <h1>{titleFor(location, new URLSearchParams(search))}</h1>
          </div>
          <div className="header-account">
            <NotificationBell />
            <div className="user">
              <span>{user.displayName.slice(0, 2).toUpperCase()}</span>
              <div><strong>{user.displayName}</strong><small>{ROLE_SUBTITLE[user.role]}</small></div>
            </div>
            <button className="logout-button" disabled={logout.isPending} onClick={() => logout.mutate()}>{logout.isPending ? "Saliendo…" : "Salir"}</button>
          </div>
        </header>
        {logout.error && <p className="report-error" role="alert">No se pudo cerrar sesión. Intenta nuevamente.</p>}
        {children}
      </main>
    </div>
  );
}
