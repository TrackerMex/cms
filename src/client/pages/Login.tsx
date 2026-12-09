import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, type User } from "../lib/api";

type Company = "custom_lab" | "tracker";

/** Pantalla de acceso idéntica al CRM original (selector de empresa + tema por empresa). */
export function LoginPage() {
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);
  const [company, setCompany] = useState<Company>("custom_lab");
  const login = useMutation({
    mutationFn: (body: { username: string; password: string; organization: Company }) => api<{ user: User }>("/auth/login", { method: "POST", body }),
    onSuccess: ({ user }) => queryClient.setQueryData(["me"], user),
  });
  const tracker = company === "tracker";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Desbloquea el audio de notificaciones con el gesto del usuario (los navegadores lo exigen).
    const player = new Audio("/notificacion.mp3");
    player.muted = true;
    void player.play().catch(() => {}).then(() => { player.pause(); player.muted = false; });
    const form = new FormData(event.currentTarget);
    login.mutate({ username: String(form.get("username")), password: String(form.get("password")), organization: company });
  }

  return (
    <main className={`login-page ${tracker ? "tracker-login" : "firma-login"}`}>
      <section className="brand-panel">
        <div className={`brand brand-logo ${tracker ? "tracker-brand" : "firma-brand"}`}>
          <img src={tracker ? "/tracker-logo.webp" : "/custom-lab-logo.webp"} alt={tracker ? "Tracker México GPS" : "Custom Lab · Ride Your Style"} />
        </div>
        <div className="brand-message">
          <p className="eyebrow light">{tracker ? "COORDINACIÓN GPS" : "CONTROL DE SERVICIOS"}</p>
          <h1>{tracker ? <>Servicios listos,<br />equipos conectados.</> : <>Cada unidad,<br />siempre localizada.</>}</h1>
          <p>{tracker ? "Coordina citas, técnicos, dispositivos y resultados de cada servicio solicitado por Custom Lab." : "Administra instalaciones, revisiones y desinstalaciones de equipos GPS desde un solo lugar."}</p>
        </div>
        <div className="brand-footer"><span>●</span> {tracker ? "Acceso operativo para Tracker México GPS" : "Plataforma segura para tu equipo"}</div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <div className={`mobile-brand ${tracker ? "tracker-brand" : "firma-brand"}`}>
            <img src={tracker ? "/tracker-logo.webp" : "/custom-lab-logo.webp"} alt={tracker ? "Tracker México GPS" : "Custom Lab"} />
          </div>
          <p className="eyebrow">BIENVENIDO</p>
          <h2>Inicia sesión</h2>
          <p className="muted">Selecciona tu empresa e ingresa tus datos.</p>
          <div className="login-company-label">¿A qué empresa perteneces?</div>
          <div className="company-selector">
            <button type="button" className={!tracker ? "selected" : ""} onClick={() => { setCompany("custom_lab"); login.reset(); }}>
              <span>CL</span><div><strong>Custom Lab</strong><small>Solicitantes</small></div><b>✓</b>
            </button>
            <button type="button" className={tracker ? "selected" : ""} onClick={() => { setCompany("tracker"); login.reset(); }}>
              <span>T</span><div><strong>Tracker México GPS</strong><small>ATC, resultados y consulta</small></div><b>✓</b>
            </button>
          </div>
          <label className="field"><span>Usuario</span>
            <input name="username" autoComplete="username" autoCapitalize="none" placeholder={tracker ? "Miriam Flores o Campos 117" : "Carlos CL"} required />
          </label>
          <label className="field"><span>Contraseña</span>
            <div className="password">
              <input name="password" autoComplete="current-password" type={showPassword ? "text" : "password"} placeholder="Tu contraseña" required />
              <button type="button" onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Ocultar" : "Ver"}</button>
            </div>
          </label>
          {login.error && <div className="login-error">{login.error.message}</div>}
          <div className="login-options"><label><input type="checkbox" /> Recordarme</label><button type="button">¿Olvidaste tu contraseña?</button></div>
          <button className="primary full" type="submit" disabled={login.isPending}>{login.isPending ? "Verificando…" : "Entrar al CRM"} <span>→</span></button>
          <p className="help">¿Necesitas acceso? Contacta al administrador.</p>
        </form>
      </section>
    </main>
  );
}
