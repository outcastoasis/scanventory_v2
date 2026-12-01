export const BORROW_SESSION_SECONDS = 30;
export const RETURN_SESSION_SECONDS = 15;
export const REQUEST_TIMEOUT_MS = 15000;
export const INACTIVITY_SECONDS = 30;
export const FEEDBACK_FADE_MS = 400;

export function parseScanCode(value) {
  const code = String(value ?? "").trim().toLowerCase();
  if (code.length > 512) return { type: "invalid", code };
  if (["cancel", "return", "reload"].includes(code)) return { type: code, code };
  if (/^usr[^\s/?#]+$/.test(code)) return { type: "user", code };
  if (/^tool[^\s/?#]+$/.test(code)) return { type: "tool", code };
  if (/^dur[1-5]$/.test(code)) {
    return { type: "duration", code, days: Number(code.slice(3)) };
  }
  return { type: "invalid", code };
}

const initialSelection = () => ({
  phase: "idle",
  mode: "borrow",
  user: null,
  tool: null,
  message: "Bitte zuerst Benutzer scannen",
  statusType: "info",
  borrowCountdown: null,
  returnCountdown: null,
});

const userLabel = (user) =>
  [user?.first_name, user?.last_name]
    .filter((part) => typeof part === "string" && part)
    .join(" ") ||
  (typeof user?.username === "string" && user.username) || user?.qr_code;

const toolLabel = (tool) =>
  (typeof tool?.name === "string" && tool.name) || tool?.qr_code;

const matchesCode = (record, code) =>
  typeof record?.qr_code === "string" && record.qr_code.toLowerCase() === code;

class ScanRequestError extends Error {
  constructor(message, status = 0, uncertain = false) {
    super(message);
    this.status = status;
    this.uncertain = uncertain;
  }
}

// One selection, one replaceable lookup, and at most one write. A reset invalidates
// reads immediately; an already submitted write must still report its real outcome.
export function createScanFlow({
  request,
  onSaved = () => {},
  onReload = () => {},
  onReset = () => {},
  clock = globalThis,
  now = () => Date.now(),
}) {
  let state = {
    ...initialSelection(),
    result: null,
    previousResult: null,
    resultExpanded: false,
    resultFading: false,
    inactivityFading: false,
    pendingWrite: null,
  };
  const listeners = new Set();
  let generation = 0;
  let lookup = null;
  let mutation = null;
  let sessionTimer = null;
  let countdownTimer = null;
  let resultTimer = null;
  let resultFadeTimer = null;
  let infoTimer = null;
  let inactivityTimer = null;
  let inactivityFadeTimer = null;
  let inactivityDeadline = null;
  let resultId = 0;

  const update = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const clearSession = () => {
    clock.clearTimeout(sessionTimer);
    clock.clearInterval(countdownTimer);
    sessionTimer = countdownTimer = null;
  };
  const invalidateLookup = () => {
    generation++;
    lookup?.abort();
    lookup = null;
    clock.clearTimeout(infoTimer);
    infoTimer = null;
  };
  const dismissResult = () => {
    clock.clearTimeout(resultTimer);
    clock.clearTimeout(resultFadeTimer);
    resultTimer = resultFadeTimer = null;
    update({ resultExpanded: false, resultFading: false });
  };
  const reset = (message = "Vorgang zurückgesetzt. Bitte zuerst Benutzer scannen") => {
    invalidateLookup();
    clearSession();
    dismissResult();
    update({ ...initialSelection(), message, result: null, previousResult: null, inactivityFading: false });
    onReset();
  };
  const expireInactivity = () => {
    clock.clearTimeout(inactivityTimer);
    clock.clearTimeout(inactivityFadeTimer);
    inactivityTimer = inactivityFadeTimer = inactivityDeadline = null;
    // A submitted write may finish, but its old feedback must stay cleared.
    if (mutation) mutation.hideOutcome = true;
    reset(initialSelection().message);
  };
  const checkInactivity = () => {
    if (inactivityDeadline !== null && now() >= inactivityDeadline) {
      expireInactivity();
      return true;
    }
    return false;
  };
  const recordActivity = () => {
    // Check the wall clock too: browser timers can be delayed in hidden tabs.
    checkInactivity();
    clock.clearTimeout(inactivityTimer);
    clock.clearTimeout(inactivityFadeTimer);
    update({ inactivityFading: false });
    inactivityDeadline = now() + INACTIVITY_SECONDS * 1000;
    inactivityFadeTimer = clock.setTimeout(() => {
      update({ inactivityFading: true });
    }, INACTIVITY_SECONDS * 1000 - FEEDBACK_FADE_MS);
    inactivityTimer = clock.setTimeout(expireInactivity, INACTIVITY_SECONDS * 1000);
  };
  const nextStep = () => {
    if (state.phase === "saving") return "Speicherung läuft. Bitte warten.";
    if (state.phase === "loading-user") return "Benutzer wird geprüft. Bitte warten.";
    if (state.phase === "loading-tool") return "Werkzeug wird geprüft. Bitte warten.";
    if (state.mode === "return") return "Bitte Werkzeug für die Rückgabe scannen.";
    if (state.tool && state.user) return "Bitte eine Dauer von 1 bis 5 Tagen wählen.";
    if (state.user) return "Bitte Werkzeug scannen.";
    return "Bitte zuerst Benutzer scannen. Für eine Rückgabe den Rückgabe-Code scannen.";
  };
  const present = ({
    type,
    title,
    reason = "",
    details = [],
    nextStep: step = nextStep(),
    detached = false,
  }) => {
    const duration = type === "success" ? 5000 : 8000;
    const result = {
      id: ++resultId,
      type, title, reason, details,
      nextStep: step,
      duration,
      detached,
    };
    if (detached) {
      // A background write must not hide or replace feedback for a newer scan.
      update({ previousResult: result });
      return;
    }
    dismissResult();
    update({
      result,
      resultExpanded: true,
      message: step,
      statusType: state.phase === "saving" ? "pending" : type,
    });
    resultTimer = clock.setTimeout(dismissResult, duration);
    resultFadeTimer = clock.setTimeout(() => {
      update({ resultFading: true });
    }, duration - FEEDBACK_FADE_MS);
  };
  const armSession = () => {
    clearSession();
    const returning = state.mode === "return";
    const seconds = returning ? RETURN_SESSION_SECONDS : BORROW_SESSION_SECONDS;
    const key = returning ? "returnCountdown" : "borrowCountdown";
    const deadline = now() + seconds * 1000;
    update({ [key]: seconds });
    countdownTimer = clock.setInterval(() => {
      update({ [key]: Math.max(0, Math.ceil((deadline - now()) / 1000)) });
    }, 1000);
    sessionTimer = clock.setTimeout(() => {
      if (checkInactivity()) return;
      reset(returning
        ? "Rückgabemodus abgelaufen. Bitte Benutzer oder Rückgabe-Code scannen."
        : "Session abgelaufen. Bitte zuerst Benutzer scannen.");
    }, seconds * 1000);
  };

  async function api(path, options, controller, writing = false) {
    let timeout;
    try {
      return await Promise.race([
        (async () => {
          const response = await request(path, { ...options, signal: controller.signal });
          const data = await response.json().catch(() => null);
          if (!response.ok) {
            throw new ScanRequestError(
              typeof data?.error === "string" ? data.error : `Serverfehler (${response.status})`,
              response.status,
              writing && response.status >= 500,
            );
          }
          if (!writing && (!data || typeof data !== "object" || Array.isArray(data))) {
            throw new ScanRequestError("Der Server hat ungültige Daten geliefert.");
          }
          return data;
        })(),
        new Promise((_, reject) => {
          timeout = clock.setTimeout(() => {
            reject(new ScanRequestError("Der Server antwortet nicht rechtzeitig.", 0, writing));
            controller.abort();
          }, REQUEST_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      if (error instanceof ScanRequestError) throw error;
      throw new ScanRequestError("Die Verbindung zum Server ist unterbrochen.", 0, writing);
    } finally {
      clock.clearTimeout(timeout);
    }
  }

  const stablePhase = () => {
    if (state.mode === "return") return "return-ready";
    if (state.user) return state.tool ? "duration" : "ready-tool";
    return "idle";
  };
  const requestLookup = async (path, phase, onSuccess) => {
    invalidateLookup();
    const version = generation;
    const controller = new AbortController();
    lookup = controller;
    update({
      phase,
      statusType: "info",
      message: phase === "loading-user" ? "Benutzer wird geprüft …" : "Werkzeug wird geprüft …",
    });
    try {
      const data = await api(path, {}, controller);
      checkInactivity();
      if (version !== generation) return;
      onSuccess(data);
    } catch (error) {
      checkInactivity();
      if (version !== generation) return;
      update({ phase: stablePhase() });
      present({
        type: "error",
        title: phase === "loading-user" ? "Benutzer nicht erkannt" : "Werkzeug nicht erkannt",
        reason: error.status === 404
          ? phase === "loading-user" ? "Dieser Benutzer ist nicht bekannt." : "Dieses Werkzeug ist nicht bekannt."
          : error instanceof ScanRequestError ? error.message : "Die Serverantwort konnte nicht verarbeitet werden.",
      });
    } finally {
      if (lookup === controller) lookup = null;
    }
  };

  async function write(kind, days) {
    if (mutation) {
      if (kind === "return") update({ phase: "return-ready", tool: null });
      present({
        type: "error",
        title: "Speicherung läuft noch",
        reason: "Das Ergebnis des vorherigen Vorgangs steht noch aus. Bitte kurz warten.",
      });
      return;
    }
    clearSession();
    invalidateLookup();
    const job = {
      generation,
      user: state.user,
      tool: state.tool,
      controller: new AbortController(),
    };
    mutation = job;
    const returning = kind === "return";
    const details = [{ label: "Werkzeug", value: toolLabel(job.tool) }];
    if (!returning) details.push(
      { label: "Benutzer", value: userLabel(job.user) },
      { label: "Ausleihdauer", value: `${days} ${days === 1 ? "Tag" : "Tage"}` },
    );
    update({
      phase: "saving",
      pendingWrite: kind,
      borrowCountdown: null,
      returnCountdown: null,
      statusType: "pending",
      message: returning ? "Rückgabe wird gespeichert …" : "Ausleihe wird gespeichert …",
    });
    let outcome;
    try {
      const path = returning ? "/api/reservations/return-tool" : "/api/reservations";
      const options = {
        method: returning ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(returning
          ? { tool: job.tool.qr_code }
          : { user: job.user.qr_code, tool: job.tool.qr_code, duration: days }),
      };
      try {
        await api(path, options, job.controller, true);
      } catch (error) {
        // A 404 may mean an unknown tool. Only 405 justifies a method fallback.
        if (!returning || error.status !== 405) throw error;
        await api(path, { ...options, method: "POST" }, job.controller, true);
      }
      outcome = {
        type: "success",
        title: returning ? "Rückgabe erfolgreich" : "Ausleihe erfolgreich",
        details,
      };
    } catch (error) {
      outcome = {
        type: "error",
        title: error.uncertain
          ? returning ? "Rückgabe nicht bestätigt" : "Ausleihe nicht bestätigt"
          : returning ? "Rückgabe nicht möglich" : "Ausleihe nicht möglich",
        reason: error.uncertain
          ? `${error.message} Bitte im Kalender prüfen, ob der Vorgang gespeichert wurde, bevor du ihn wiederholst.`
          : error.message,
        details,
      };
    }
    // No old request may restore a user, tool, timer or dialog after cancel.
    checkInactivity();
    const detached = job.generation !== generation;
    mutation = null;
    update({ pendingWrite: null });
    if (!detached) {
      update(returning
        ? { ...initialSelection() }
        : { phase: "ready-tool", tool: null, statusType: "info" });
      if (!returning) armSession();
    }
    if (!job.hideOutcome) {
      present({
        ...outcome,
        detached,
        nextStep: detached
          ? "Ergebnis des vorherigen Vorgangs. Die aktuelle Auswahl bleibt bestehen."
          : nextStep(),
      });
    }
    // Refresh even on an uncertain outcome: a timed out write may have committed.
    onSaved();
  }

  function formatToolInfo(data) {
    if (typeof data.tool?.qr_code !== "string") throw new ScanRequestError("Der Server hat ungültige Werkzeugdaten geliefert.");
    const date = (value) => {
      const parsed = new Date(String(value).replace(" ", "T"));
      return Number.isNaN(parsed.getTime()) ? "Unbekannt" : parsed.toLocaleString("de-CH");
    };
    const reservationLabel = (r) => `${userLabel(r.user) || "Unbekannt"}: ${date(r.start)} – ${date(r.end)}`;
    let message = `Werkzeug: ${toolLabel(data.tool)}\nStatus: ${data.tool.is_borrowed ? "Reserviert" : "Frei"}`;
    if (data.active_reservation) message += `\n\nAktuell reserviert von ${reservationLabel(data.active_reservation)}`;
    if (Array.isArray(data.upcoming_reservations) && data.upcoming_reservations.length) {
      message += `\n\nNächste Reservationen:\n${data.upcoming_reservations.map(reservationLabel).join("\n")}`;
    }
    return message;
  }

  async function scan(value) {
    recordActivity();
    const parsed = parseScanCode(value);
    // Global commands must precede busy checks, parsing errors and dialog handling.
    if (parsed.type === "cancel") {
      reset();
      return;
    }
    if (parsed.type === "reload") {
      if (mutation) {
        present({
          type: "error",
          title: "Speicherung läuft noch",
          reason: "Bitte das Ergebnis der laufenden Speicherung abwarten.",
        });
      } else {
        reset();
        onReload();
      }
      return;
    }
    if (parsed.type === "invalid") {
      present({
        type: "error",
        title: "Code nicht erkannt",
        reason: parsed.code.startsWith("dur")
          ? "Ungültige Ausleihdauer. Erlaubt sind die Codes dur1 bis dur5."
          : "Dieser QR-Code gehört zu keinem verfügbaren Scan-Schritt.",
      });
      return;
    }
    if (state.phase === "saving") {
      present({
        type: "error",
        title: "Speicherung läuft noch",
        reason: "Der zusätzliche Scan wurde nicht übernommen. Bitte das Ergebnis abwarten.",
      });
      return;
    }
    if (parsed.type === "return") {
      reset();
      update({ mode: "return", phase: "return-ready", message: "Rückgabemodus aktiv. Bitte Werkzeug scannen." });
      armSession();
      return;
    }
    if (parsed.type === "user") {
      reset();
      await requestLookup(`/api/users/qr/${encodeURIComponent(parsed.code)}`, "loading-user", (user) => {
        if (!matchesCode(user, parsed.code)) throw new ScanRequestError("Der Server hat ungültige Benutzerdaten geliefert.");
        update({ phase: "ready-tool", user, message: `Benutzer erkannt: ${userLabel(user)}\nBitte Werkzeug scannen`, statusType: "info" });
        armSession();
      });
      return;
    }
    if (parsed.type === "tool") {
      if (state.phase === "loading-user") {
        present({ type: "error", title: "Benutzer wird noch geprüft", reason: "Bitte das Ergebnis des Benutzer-Scans abwarten und danach das Werkzeug scannen." });
        return;
      }
      dismissResult();
      if (state.user || state.mode === "return") {
        update({ tool: null });
        await requestLookup(`/api/tools/qr/${encodeURIComponent(parsed.code)}`, "loading-tool", (tool) => {
          if (!matchesCode(tool, parsed.code)) throw new ScanRequestError("Der Server hat ungültige Werkzeugdaten geliefert.");
          update({ tool });
          if (state.mode === "return") {
            // The write owns its errors and always settles the pending state.
            void write("return");
          } else {
            update({
              phase: "duration",
              message: `Werkzeug erkannt: ${toolLabel(tool)}\nBitte Ausleihdauer wählen oder scannen`,
              statusType: "info",
            });
            armSession();
          }
        });
      } else {
        await requestLookup(`/api/tools/info/${encodeURIComponent(parsed.code)}`, "loading-info", (data) => {
          if (!matchesCode(data.tool, parsed.code)) throw new ScanRequestError("Der Server hat ungültige Werkzeugdaten geliefert.");
          update({ phase: "idle", message: formatToolInfo(data), statusType: "info" });
          const version = generation;
          infoTimer = clock.setTimeout(() => {
            if (version === generation) update({ message: nextStep() });
          }, 20000);
        });
      }
      return;
    }
    if (parsed.type === "duration") {
      if (state.mode === "return" || !state.user || !state.tool || state.phase !== "duration") {
        present({ type: "error", title: "Dauer jetzt nicht möglich", reason: "Eine Ausleihdauer kann erst nach Benutzer und Werkzeug gewählt werden." });
        return;
      }
      dismissResult();
      await write("borrow", parsed.days);
    }
  }

  return {
    scan,
    cancel: () => {
      recordActivity();
      reset();
    },
    checkInactivity,
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      invalidateLookup();
      clearSession();
      clock.clearTimeout(resultTimer);
      clock.clearTimeout(resultFadeTimer);
      clock.clearTimeout(inactivityTimer);
      clock.clearTimeout(inactivityFadeTimer);
      inactivityTimer = inactivityFadeTimer = inactivityDeadline = null;
    },
  };
}
