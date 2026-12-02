import { useCallback, useEffect, useRef, useState } from "react";
import { jwtDecode } from "jwt-decode";
import { clearToken, getToken, setToken } from "../utils/authUtils";
import { zurichNow } from "../utils/mobileReservations";

const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export default function useMobileReservations() {
  const [reservations, setReservations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [session, setSession] = useState(null);
  const [sessionError, setSessionError] = useState("");
  const [sessionLoading, setSessionLoading] = useState(() => !!getToken());
  const [now, setNow] = useState(zurichNow);
  const reservationRequest = useRef(null);
  const sessionRequest = useRef(null);

  const expireSession = useCallback(() => {
    sessionRequest.current?.abort();
    clearToken();
    setSession(null);
    setSessionLoading(false);
    setSessionError("Bitte erneut anmelden.");
  }, []);

  const logout = useCallback(() => {
    sessionRequest.current?.abort();
    clearToken();
    setSession(null);
    setSessionLoading(false);
    setSessionError("");
  }, []);

  const refreshSession = useCallback(async () => {
    sessionRequest.current?.abort();
    const token = getToken();
    if (!token) { setSession(null); setSessionLoading(false); return false; }
    try {
      if (!(jwtDecode(token).exp * 1000 > Date.now())) { expireSession(); return; }
    } catch { expireSession(); return; }
    const controller = new AbortController();
    sessionRequest.current = controller;
    setSessionLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (controller.signal.aborted || getToken() !== token) return;
      if (response.status === 401 || response.status === 404) { expireSession(); return; }
      if (!response.ok) throw new Error("Berechtigungen konnten nicht geladen werden.");
      const data = await response.json();
      if (controller.signal.aborted || getToken() !== token) return;
      if (!(data.user?.id ?? data.user_id)) throw new Error("Benutzerdaten fehlen.");
      setSession({
        user: { ...data.user, id: data.user?.id ?? data.user_id, username: data.username, role: data.role },
        permissions: data.permissions || {},
        expires: jwtDecode(token).exp * 1000,
      });
      setSessionError("");
      return true;
    } catch {
      if (!controller.signal.aborted) setSessionError("Berechtigungen konnten nicht geladen werden.");
      return false;
    } finally {
      if (!controller.signal.aborted) setSessionLoading(false);
    }
  }, [expireSession]);

  const refresh = useCallback(async () => {
    setNow(zurichNow());
    reservationRequest.current?.abort();
    const controller = new AbortController();
    reservationRequest.current = controller;
    setRefreshing(true);
    try {
      const response = await fetch(`${API_URL}/api/reservations`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error("Reservationen konnten nicht geladen werden.");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Ungültige Antwort des Servers.");
      if (!controller.signal.aborted) { setReservations(data); setError(""); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause.name === "TimeoutError" ? "Keine Antwort vom Server." : "Reservationen konnten nicht geladen werden.");
    } finally {
      if (!controller.signal.aborted) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  const login = async (credentials, remember) => {
    const response = await fetch(`${API_URL}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(response.status === 401 ? "Benutzername oder Passwort stimmt nicht." : "Anmelden derzeit nicht möglich.");
    const data = await response.json();
    if (!data.token) throw new Error("Anmelden fehlgeschlagen.");
    setToken(data.token, remember);
    if (!await refreshSession()) throw new Error("Berechtigungen konnten nicht geladen werden. Bitte erneut versuchen.");
  };

  useEffect(() => {
    refresh();
    refreshSession();
    const update = () => {
      setNow(zurichNow());
      if (document.visibilityState === "visible") refresh();
    };
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      update();
      refreshSession();
    };
    const timer = window.setInterval(update, 30000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    window.addEventListener("scanventory:reservations:refresh", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("scanventory:reservations:refresh", update);
      reservationRequest.current?.abort();
      sessionRequest.current?.abort();
    };
  }, [refresh, refreshSession]);

  useEffect(() => {
    if (!session) return;
    const timeout = window.setTimeout(expireSession, Math.max(0, session.expires - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [session, expireSession]);

  const applyChange = (reservation, deleted) => {
    setReservations((previous) => deleted ? previous.filter((item) => item.id !== reservation.id) : previous.map((item) => item.id === reservation.id ? reservation : item));
    refresh();
  };

  return { reservations, loading, refreshing, error, session, sessionError, sessionLoading, now, refresh, refreshSession, login, logout, expireSession, applyChange };
}
