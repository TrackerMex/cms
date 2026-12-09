import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { api, type Notification } from "../lib/api";
import { useUser } from "../lib/session";

type Feed = { notifications: Notification[]; unreadCount: number };

/** Campana de notificaciones con el mismo markup que el CRM original + sonido. */
export function NotificationBell() {
  const user = useUser();
  const readOnly = user.role === "viewer";
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { data, error, isPending, refetch, isFetching } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<Feed>("/notifications"),
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,
  });
  const markRead = useMutation({
    mutationFn: (body: { id: number } | { all: true }) => api("/notifications/read", { method: "POST", body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const sound = useNotificationSound(!readOnly);
  const unread = data?.unreadCount ?? 0;
  const items = data?.notifications ?? [];

  // Avisos nuevos: suena y refresca listados.
  const lastSeen = useRef<number | null>(null);
  const { play } = sound;
  useEffect(() => {
    if (!data) return;
    const newest = data.notifications[0]?.id ?? 0;
    if (lastSeen.current !== null && newest > lastSeen.current) {
      const fresh = data.notifications.filter((n) => n.id > lastSeen.current! && !n.readAt).length;
      for (let i = 0; i < Math.min(fresh, 3); i++) play();
      queryClient.invalidateQueries({ queryKey: ["services"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "summary"] });
    }
    lastSeen.current = Math.max(lastSeen.current ?? 0, newest);
  }, [data, play, queryClient]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); root.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);

  function openItem(n: Notification) {
    if (!readOnly && !n.readAt) markRead.mutate({ id: n.id });
    setOpen(false);
    navigate(`/servicios/${n.serviceId}/abrir`);
  }

  return (
    <div className="notifications" ref={root}>
      {!readOnly && (
        <button type="button" className="notification-sound" aria-pressed={sound.enabled} onClick={sound.toggle} aria-label="Sonido de notificaciones"
          title={sound.enabled ? "Silenciar notificaciones" : "Activar sonido"}>
          <span aria-hidden="true">{sound.enabled ? "🔊" : "🔇"}</span><span>{sound.enabled ? "Sonido activado" : "Sonido silenciado"}</span>
        </button>
      )}
      <button type="button" className="notification-bell" aria-expanded={open} aria-controls="notification-panel"
        aria-label={`Notificaciones${unread ? `, ${unread} sin leer` : ""}`} onClick={() => { setOpen(!open); if (!open) void refetch(); }}>
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4M12 2V1" /></svg>
        {unread > 0 && <span className="notification-count">{unread > 99 ? "99+" : unread}</span>}
        {error && <span className="notification-error-dot" aria-label="Error al actualizar" />}
      </button>
      {open && (
        <section className="notification-panel" id="notification-panel" aria-label="Notificaciones">
          <div className="notification-heading">
            <div><h3>Notificaciones</h3><p>{unread} sin leer · últimos 50 avisos</p></div>
            <button type="button" className="notification-close" aria-label="Cerrar notificaciones" onClick={() => setOpen(false)}>×</button>
          </div>
          <div className="notification-tools">
            <button type="button" disabled={isFetching} onClick={() => void refetch()}>Actualizar</button>
            {!readOnly && <button type="button" disabled={!unread || markRead.isPending} onClick={() => markRead.mutate({ all: true })}>Marcar todas como leídas</button>}
          </div>
          {error && <p className="report-error" role="alert">{error.message} Los avisos visibles pueden estar desactualizados.</p>}
          {isPending ? <p className="notification-empty">Cargando…</p> : !items.length ? <p className="notification-empty">Sin notificaciones por el momento.</p> : (
            <div className="notification-list">
              {items.map((n) => (
                <button type="button" className={`notification-item ${n.readAt ? "" : "unread"}`} key={n.id} onClick={() => openItem(n)}>
                  <strong>{!n.readAt && <i aria-label="Sin leer" />}{n.title}</strong>
                  <span>{n.message}</span>
                  <small>{new Date(n.createdAt).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })} · Abrir servicio →</small>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const MUTED_KEY = "crm-notification-muted";

/** Sonido de aviso. Si el navegador bloquea el audio, se reintenta con el siguiente clic o tecla. */
function useNotificationSound(allowed: boolean) {
  const [enabled, setEnabled] = useState(() => { try { return allowed && localStorage.getItem(MUTED_KEY) !== "1"; } catch { return allowed; } });
  const audio = useRef<HTMLAudioElement | null>(null);
  const queued = useRef(0);

  const playNext = useCallback(() => {
    if (!queued.current) return;
    audio.current ??= new Audio("/notificacion.mp3");
    const player = audio.current;
    player.onended = playNext;
    if (!player.paused && !player.ended) return;
    queued.current--;
    player.currentTime = 0;
    player.play().catch((e) => { if (e instanceof DOMException && e.name === "NotAllowedError") queued.current++; });
  }, []);

  useEffect(() => {
    window.addEventListener("pointerdown", playNext);
    window.addEventListener("keydown", playNext);
    return () => { window.removeEventListener("pointerdown", playNext); window.removeEventListener("keydown", playNext); };
  }, [playNext]);

  const play = useCallback(() => { if (!enabled) return; queued.current++; playNext(); }, [enabled, playNext]);
  const toggle = useCallback(() => {
    setEnabled((on) => {
      try { localStorage.setItem(MUTED_KEY, on ? "1" : "0"); } catch { /* sin almacenamiento */ }
      if (on) { queued.current = 0; audio.current?.pause(); }
      return !on;
    });
  }, []);
  return { enabled, play, toggle };
}
