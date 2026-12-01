// Home.jsx - Hauptseite der Scanventory App
import { useState, useEffect, useMemo } from "react";
import { faQuestionCircle } from "@fortawesome/free-solid-svg-icons";
import ScannerHandler from "../components/ScannerHandler";
import ScanResult from "../components/ScanResult";
import DurationQrTile from "../components/DurationQrTile";
import useScanFlow from "../hooks/useScanFlow";
import { BORROW_SESSION_SECONDS, RETURN_SESSION_SECONDS, FEEDBACK_FADE_MS } from "../utils/scanFlow";
import CalendarView from "../components/CalendarView";
import StaticQrCodes from "../components/StaticQrCodes";
import { jwtDecode } from "jwt-decode";
import QRCode from "qrcode";
import {
  getToken,
  setToken,
  clearToken,
  isTokenExpired,
} from "../utils/authUtils";

// Styles
import "../styles/Home.css";
import "../styles/DurationPopUp.css";

// Font Awesome
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCog,
  faTools,
  faUser,
  faKey,
  faPlus,
  faSignOutAlt,
  faWrench,
  faEye,
  faEyeSlash,
  faBars,
  faQrcode,
} from "@fortawesome/free-solid-svg-icons";
import LoginPopup from "../components/LoginPopup";
import "../styles/LoginPopup.css";

function Home() {
  const autoFollowCurrentWeek =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("autofollowWeek") === "1";

  const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
  const {
    phase,
    user: scannedUser,
    message,
    statusType: scanStatusType,
    result: scanResult,
    previousResult,
    resultExpanded: showScanResult,
    resultFading,
    inactivityFading,
    pendingWrite,
    borrowCountdown,
    returnCountdown,
    handleScan,
    cancelScan,
  } = useScanFlow(API_URL);
  const showDurationModal = phase === "duration";
  const pageFeedback = showScanResult ? scanResult?.type : undefined;
  const pageFeedbackFading = pageFeedback && (resultFading || inactivityFading);
  const borrowSessionLabel = scannedUser
    ? `Ausleih-Session aktiv für ${[scannedUser.first_name, scannedUser.last_name].filter((part) => typeof part === "string" && part).join(" ") || scannedUser.qr_code}`
    : "";
  const [reservations, setReservations] = useState([]);
  const [permissions, setPermissions] = useState({});

  const [loginData, setLoginData] = useState({ username: "", password: "" });
  const [loggedInUser, setLoggedInUser] = useState(null);
  const [role, setRole] = useState(null);
  const [rememberMe, setRememberMe] = useState(false);

  const [showChangePw, setShowChangePw] = useState(false);
  const [pwData, setPwData] = useState({
    old_password: "",
    new_password: "",
    confirm_password: "",
  });

  const [pwShow, setPwShow] = useState({
    old: false,
    nw: false,
    confirm: false,
  });
  const [changingPw, setChangingPw] = useState(false);

  const [me, setMe] = useState(null);

  const [showLoginPopup, setShowLoginPopup] = useState(false);

  // 3) handleChangePassword anpassen (ersetzt deine aktuelle Funktion)
  const handleChangePassword = async () => {
    if (!pwData.new_password || !pwData.confirm_password) {
      alert("❌ Bitte neues Passwort zweimal eingeben.");
      return;
    }
    if (pwData.new_password !== pwData.confirm_password) {
      alert("❌ Neues Passwort stimmt nicht überein.");
      return;
    }

    setChangingPw(true);
    try {
      const res = await fetchWithAuth(`${API_URL}/api/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          old_password: pwData.old_password,
          new_password: pwData.new_password,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Fehler beim Speichern");

      alert("✅ Passwort erfolgreich geändert");
      setShowChangePw(false);
      setPwData({ old_password: "", new_password: "", confirm_password: "" });
      setPwShow({ old: false, nw: false, confirm: false });
    } catch (err) {
      alert("❌ " + err.message);
    } finally {
      setChangingPw(false);
    }
  };

  const activeReservations = useMemo(() => {
    const now = new Date();

    const toLocalDate = (s) => new Date(String(s).replace(" ", "T"));

    const computeUserLabel = (u) => {
      if (!u) return "Unbekannt";
      const first = (u.first_name || "").trim();
      const last = (u.last_name || "").trim();
      if (first && last) {
        if (first.toLowerCase() === last.toLowerCase()) return first;
        return `${first} ${last}`;
      }
      let label = (u.display_name || u.username || "").trim();
      label = label.replace(/\s*(?:\(|-|–|—)\s*[^)]*\)?\s*$/i, "");
      return label || "Unbekannt";
    };

    return (reservations || [])
      .filter((r) => {
        const start = toLocalDate(r.start);
        const end = toLocalDate(r.end);
        return start <= now && end >= now; // Nur aktuell laufende
      })
      .sort((a, b) => toLocalDate(a.end) - toLocalDate(b.end))
      .map((r) => ({
        ...r,
        _userLabel: computeUserLabel(r.user),
        _toolLabel: r.tool?.name || r.tool?.qr_code || "Unbekannt",
      }));
  }, [reservations]);

  const formatEnd = (s) => {
    const d = new Date(String(s).replace(" ", "T"));
    return d.toLocaleDateString("de-CH");
  };

  const fetchWithAuth = (url, options = {}) => {
    const token = getToken();
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(url, { ...options, headers });
  };

  const fetchReservations = () => {
    fetchWithAuth(`${API_URL}/api/reservations`)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Reservations-Request fehlgeschlagen: ${res.status}`);
        }
        return res.json();
      })
      .then((data) => setReservations(Array.isArray(data) ? data : []))
      .catch((err) =>
        console.error("Fehler beim Laden der Reservationen:", err),
      );
  };

  const handleLogin = () => {
    fetch(`${API_URL}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(loginData),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Login fehlgeschlagen");
        const data = await res.json();

        // Token & Basisdaten speichern
        setToken(data.token, rememberMe);
        setLoggedInUser(data.username);
        setRole(data.role);
        setLoginData({ username: "", password: "" });

        // Berechtigungen separat aus /api/me laden
        try {
          const meRes = await fetch(`${API_URL}/api/me`, {
            headers: {
              Authorization: `Bearer ${data.token}`,
            },
          });
          const meData = await meRes.json();
          if (meRes.ok) {
            setPermissions(meData.permissions || {});
            setMe(meData.user || null);
          }
        } catch (err) {
          console.error("Fehler beim Laden der Rechte:", err);
        }

        // Seite neu laden (optional)
        setTimeout(() => window.location.reload(), 50);
      })
      .catch(() => alert("❌ Ungültiger Login"));
  };

  const handleLogout = () => {
    setLoggedInUser(null);
    setRole(null);
    clearToken();
    setTimeout(() => window.location.reload(), 50);
  };

  const downloadMyQr = async () => {
    if (!me?.qr_code) return;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    const qrSize = 200;
    const padding = 20;

    const line1 = `${me.first_name || ""} ${me.last_name || ""}`.trim();
    const lineUsername = (me.username || "").trim();
    const line2 = me.company_name || "";
    const code = me.qr_code || "";

    function wrapLines(ctx, text, maxWidth) {
      const words = String(text || "").split(" ");
      const lines = [];
      let line = "";

      for (let w of words) {
        const test = line + w + " ";
        if (ctx.measureText(test).width > maxWidth && line !== "") {
          lines.push(line.trim());
          line = w + " ";
        } else {
          line = test;
        }
      }
      if (line) lines.push(line.trim());
      return lines;
    }

    const maxWidth = 450;
    const lineHeight = 34;

    ctx.font = "26px Arial";
    const codeLines = wrapLines(ctx, code, maxWidth);

    ctx.font = "bold 40px Arial";
    const nameLines = wrapLines(ctx, line1, maxWidth);

    ctx.font = "italic 26px Arial";
    const usernameLines = lineUsername
      ? wrapLines(ctx, lineUsername, maxWidth)
      : [];

    ctx.font = "26px Arial";
    const catLines = line2 ? wrapLines(ctx, line2, maxWidth) : [];

    const allLines = [
      ...codeLines.map((t) => ({ text: t, font: "26px Arial" })),
      ...nameLines.map((t) => ({ text: t, font: "bold 40px Arial" })),
      ...usernameLines.map((t) => ({ text: t, font: "italic 26px Arial" })),
      ...catLines.map((t) => ({ text: t, font: "26px Arial" })),
    ];

    const totalTextHeight = allLines.length * lineHeight;

    let longestWidth = 0;
    for (const line of allLines) {
      ctx.font = line.font;
      const w = ctx.measureText(line.text).width;
      if (w > longestWidth) longestWidth = w;
    }

    const canvasWidth = qrSize + padding * 3 + longestWidth;
    const availableHeight = Math.max(260, totalTextHeight + 80);

    const DPI_SCALE = 3;
    canvas.width = canvasWidth * DPI_SCALE;
    canvas.height = availableHeight * DPI_SCALE;
    ctx.scale(DPI_SCALE, DPI_SCALE);

    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvasWidth, availableHeight);

    const qrCanvas = document.createElement("canvas");
    await QRCode.toCanvas(qrCanvas, code, { width: qrSize, margin: 0 });

    ctx.drawImage(qrCanvas, padding, (availableHeight - qrSize) / 2);

    const textX = qrSize + padding * 2;
    const startY = (availableHeight - totalTextHeight) / 2;

    let y = startY;
    for (const line of allLines) {
      ctx.font = line.font;
      ctx.fillStyle = "black";
      ctx.fillText(line.text, textX, y);
      y += lineHeight;
    }

    const base =
      `${me.qr_code}_${me.company_name || ""}_${me.first_name || ""}_${me.last_name || ""}`.replace(
        /\s+/g,
        "_",
      );

    const link = document.createElement("a");
    link.download = `${base}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  useEffect(() => {
    const startReservationPolling = () => {
      fetchReservations();
      const interval = setInterval(() => {
        fetchReservations();
      }, 30000);
      return () => clearInterval(interval);
    };

    const token = getToken();
    if (!token || isTokenExpired()) {
      clearToken();
      return startReservationPolling();
    }

    try {
      const decoded = jwtDecode(token);
      setLoggedInUser(decoded.username || "");
      setRole(decoded.role);

      fetch(`${API_URL}/api/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.permissions) setPermissions(data.permissions);
          if (data.user) setMe(data.user);
        })
        .catch((err) =>
          console.error("Fehler beim Abrufen der Berechtigungen:", err),
        );

      const timeout = decoded.exp * 1000 - Date.now();
      const logoutTimer = setTimeout(() => {
        clearToken();
        setLoggedInUser(null);
        setRole(null);
        alert("⏳ Deine Sitzung ist abgelaufen.");
        window.location.reload();
      }, timeout);

      const stopReservationPolling = startReservationPolling();

      return () => {
        clearTimeout(logoutTimer);
        stopReservationPolling();
      };
    } catch {
      clearToken();
      return startReservationPolling();
    }
  }, [API_URL]);

  useEffect(() => {
    const reload = () => fetchReservations();
    window.addEventListener("scanventory:reservations:refresh", reload);
    return () =>
      window.removeEventListener("scanventory:reservations:refresh", reload);
  }, []);

  return (
    <div
      className="home-container"
      data-scan-feedback={pageFeedback}
      data-scan-fading={pageFeedbackFading ? "true" : undefined}
      style={{ "--scan-feedback-fade-duration": `${FEEDBACK_FADE_MS}ms` }}
    >
      <div
        className={`scan-page-tint${pageFeedback ? ` scan-page-tint--${pageFeedback}` : ""}${pageFeedbackFading ? " scan-page-tint--fading" : ""}`}
        aria-hidden="true"
      />
      <header className="home-header">
        <div className="header-title">
          <h1 className="home-title">Scanventory</h1>
        </div>

        {!loggedInUser ? (
          <div className="login-wrapper">
            <button
              className="login-open-button"
              type="button"
              onClick={() => setShowLoginPopup(true)}
              title="Anmelden"
              aria-label="Anmelden"
            >
              Anmelden
            </button>

            <button
              className="home-toggle icon-button"
              type="button"
              onClick={() => (window.location.href = "/help")}
              title="Hilfe / Anleitung"
              aria-label="Hilfe / Anleitung"
            >
              <FontAwesomeIcon icon={faQuestionCircle} />
            </button>

            <LoginPopup
              open={showLoginPopup}
              onClose={() => setShowLoginPopup(false)}
              loginData={loginData}
              setLoginData={setLoginData}
              rememberMe={rememberMe}
              setRememberMe={setRememberMe}
              onLogin={() => {
                handleLogin();
                // Popup sofort schliessen – Logik bleibt unverändert,
                // Reload kommt wie bisher in handleLogin().
                setShowLoginPopup(false);
              }}
              onHelp={() => (window.location.href = "/help")}
            />
          </div>
        ) : (
          <div className="login-info">
            {/* Links: User-Info */}
            <div className="login-info-left">
              <div className="user-label">
                Angemeldet als: <strong>{loggedInUser}</strong>
              </div>
            </div>

            {/* Rechts: Actions (Icons + Hamburger) */}
            <div className="login-info-right">
              {/* Desktop Icon-Actions */}

              {(permissions.manage_users === "true" ||
                permissions.manage_tools === "true" ||
                permissions.access_admin_panel === "true") && (
                <div className="home-menu-wrapper">
                  <button className="home-toggle icon-button" type="button">
                    <FontAwesomeIcon icon={faCog} />
                  </button>

                  <div className="home-dropdown">
                    {permissions.manage_tools === "true" && (
                      <button onClick={() => (window.location.href = "/tools")}>
                        <FontAwesomeIcon icon={faTools} /> Werkzeuge
                      </button>
                    )}
                    {permissions.manage_users === "true" && (
                      <button onClick={() => (window.location.href = "/users")}>
                        <FontAwesomeIcon icon={faUser} /> Benutzer
                      </button>
                    )}
                    {permissions.access_admin_panel === "true" && (
                      <>
                        <button
                          onClick={() =>
                            (window.location.href = "/permissions")
                          }
                        >
                          <FontAwesomeIcon icon={faKey} /> Rechte
                        </button>
                        <button
                          onClick={() =>
                            (window.location.href = "/admin-panel")
                          }
                        >
                          <FontAwesomeIcon icon={faWrench} /> Admin-Panel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <button
                className="home-toggle icon-button"
                type="button"
                onClick={() => (window.location.href = "/help")}
                title="Hilfe / Anleitung"
                aria-label="Hilfe / Anleitung"
              >
                <FontAwesomeIcon icon={faQuestionCircle} />
              </button>

              <div className="home-menu-wrapper">
                <button
                  className="home-toggle icon-button"
                  type="button"
                  aria-label="Menü"
                  title="Menü"
                >
                  <FontAwesomeIcon icon={faBars} />
                </button>

                <div className="home-dropdown">
                  <button
                    onClick={() => {
                      setShowChangePw(true);
                    }}
                  >
                    <FontAwesomeIcon icon={faKey} />
                    Passwort ändern
                  </button>

                  <button onClick={downloadMyQr} disabled={!me?.qr_code}>
                    <FontAwesomeIcon icon={faQrcode} />
                    Mein QR-Code
                  </button>

                  <button onClick={handleLogout}>
                    <FontAwesomeIcon icon={faSignOutAlt} />
                    Logout
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      <section className="home-scanner">
        <div className="home-scanner-head">
          <h2>Scan-Status</h2>
          <h3 className="home-return-title">Rückgabe</h3>
        </div>

        <div className="home-scanner-row">
          <div className={`scan-box scan-box--${scanStatusType}`}>
            <div className={`scan-status-content${inactivityFading ? " scan-status-content--fading" : ""}`}>
              {!(showScanResult && scanResult) && (
                <div
                  role="status"
                  aria-atomic="true"
                  aria-busy={scanStatusType === "pending"}
                >
                  {message}
                </div>
              )}
              {scanResult && (
                <ScanResult
                  result={scanResult}
                  compact={!showScanResult}
                  fading={resultFading && showScanResult}
                  announce={!showDurationModal}
                />
              )}
              {pendingWrite && phase !== "saving" && (
                <p className="scan-pending-notice" role="status">
                  Die vorherige Speicherung wird noch geprüft. Die Auswahl wurde zurückgesetzt.
                </p>
              )}
              {previousResult && <ScanResult result={previousResult} compact />}
            </div>
            {returnCountdown !== null && (
              <div className="return-visual-wrapper">
                <div
                  className="return-visual-bar"
                  style={{ height: `${(returnCountdown / RETURN_SESSION_SECONDS) * 100}%` }}
                >
                  <span className="return-visual-time">{returnCountdown}s</span>
                </div>
              </div>
            )}
            {borrowCountdown !== null && (
              <div className="session-visual-wrapper">
                {borrowSessionLabel && (
                  <span className="session-visual-label">
                    {borrowSessionLabel}
                  </span>
                )}

                <div
                  className="session-visual-bar"
                  style={{
                    height: `${(borrowCountdown / BORROW_SESSION_SECONDS) * 100}%`,
                  }}
                >
                  <span className="session-visual-time">
                    {borrowCountdown}s
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="home-return">
            <StaticQrCodes />
          </div>
        </div>

        <ScannerHandler onScan={handleScan} />
      </section>

      {role && role !== "guest" && (
        <section className="home-manual-button">
          <button
            className="manual-reservation-button"
            onClick={() => (window.location.href = "/reservations/manual")}
          >
            <FontAwesomeIcon icon={faPlus} /> Manuelle Reservation
          </button>
        </section>
      )}

      <section className="home-calendar">
        <h2>Kalender</h2>
        <CalendarView
          reservations={reservations}
          autoFollowCurrentWeek={autoFollowCurrentWeek}
        />
      </section>

      <section className="home-scanner-head">
        <h2>Aktuell reserviert</h2>
      </section>
      <section className="home-today">
        {activeReservations.length === 0 ? (
          <div className="today-empty">Keine aktuellen Reservationen.</div>
        ) : (
          <div className="today-table-wrap">
            <table className="today-table">
              <thead>
                <tr>
                  <th>Werkzeug</th>
                  <th>Reserviert von</th>
                  <th>Rückgabe am</th>
                </tr>
              </thead>
              <tbody>
                {activeReservations.map((r) => {
                  const toolLabel =
                    r.tool?.name || r.tool?.qr_code || "Unbekannt";
                  return (
                    <tr key={r.id}>
                      <td className="c-tool" title={toolLabel}>
                        {toolLabel}
                      </td>
                      <td className="c-user">{r._userLabel}</td>
                      <td className="c-until">{formatEnd(r.end)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showDurationModal && (
        <div
          className={`duration-overlay${inactivityFading ? " duration-overlay--fading" : ""}`}
          onClick={(e) => {
            if (e.target.classList.contains("duration-overlay")) {
              cancelScan();
            }
          }}
        >
          <div className="duration-modal">
            <div className="duration-heading">
              <h3 className="duration-title">Ausleihdauer wählen</h3>
            </div>
            {showScanResult && scanResult && (
              <ScanResult result={scanResult} compact contextual fading={resultFading} />
            )}
            <div className="duration-grid">
              {[1, 2, 3, 4, 5].map((days) => (
                <DurationQrTile
                  key={days}
                  code={`dur${days}`}
                  label={`${days} ${days === 1 ? "Tag" : "Tage"}`}
                  onPick={() => handleScan(`dur${days}`)}
                />
              ))}
              <DurationQrTile code="cancel" label="Abbrechen" onPick={cancelScan} />
            </div>
          </div>
        </div>
      )}
      {showChangePw && (
        <div
          className="pw-overlay"
          onClick={(e) => {
            if (e.target.classList.contains("pw-overlay"))
              setShowChangePw(false);
          }}
        >
          <div className="pw-modal">
            <h3>Passwort ändern</h3>

            <div className="pw-field">
              <input
                type={pwShow.old ? "text" : "password"}
                placeholder="Altes Passwort"
                value={pwData.old_password}
                onChange={(e) =>
                  setPwData({ ...pwData, old_password: e.target.value })
                }
              />
              <button
                type="button"
                className="pw-eye-btn"
                onClick={() => setPwShow((p) => ({ ...p, old: !p.old }))}
                aria-label={
                  pwShow.old
                    ? "Altes Passwort verbergen"
                    : "Altes Passwort anzeigen"
                }
                title={pwShow.old ? "Verbergen" : "Anzeigen"}
              >
                <FontAwesomeIcon icon={pwShow.old ? faEyeSlash : faEye} />
              </button>
            </div>

            <div className="pw-field">
              <input
                type={pwShow.nw ? "text" : "password"}
                placeholder="Neues Passwort"
                value={pwData.new_password}
                onChange={(e) =>
                  setPwData({ ...pwData, new_password: e.target.value })
                }
              />
              <button
                type="button"
                className="pw-eye-btn"
                onClick={() => setPwShow((p) => ({ ...p, nw: !p.nw }))}
                aria-label={
                  pwShow.nw
                    ? "Neues Passwort verbergen"
                    : "Neues Passwort anzeigen"
                }
                title={pwShow.nw ? "Verbergen" : "Anzeigen"}
              >
                <FontAwesomeIcon icon={pwShow.nw ? faEyeSlash : faEye} />
              </button>
            </div>

            <div className="pw-field">
              <input
                type={pwShow.confirm ? "text" : "password"}
                placeholder="Neues Passwort bestätigen"
                value={pwData.confirm_password}
                onChange={(e) =>
                  setPwData({ ...pwData, confirm_password: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleChangePassword();
                }}
              />
              <button
                type="button"
                className="pw-eye-btn"
                onClick={() =>
                  setPwShow((p) => ({ ...p, confirm: !p.confirm }))
                }
                aria-label={
                  pwShow.confirm
                    ? "Bestätigung verbergen"
                    : "Bestätigung anzeigen"
                }
                title={pwShow.confirm ? "Verbergen" : "Anzeigen"}
              >
                <FontAwesomeIcon icon={pwShow.confirm ? faEyeSlash : faEye} />
              </button>
            </div>

            {pwData.new_password &&
              pwData.confirm_password &&
              pwData.new_password !== pwData.confirm_password && (
                <p className="pw-error">
                  ❌ Die neuen Passwörter stimmen nicht überein.
                </p>
              )}

            <p className="pw-hint">
              Das Passwort muss mindestens 8 Zeichen, eine Zahl und einen
              Grossbuchstaben enthalten.
            </p>

            <div className="pw-buttons">
              <button
                className="pw-save-btn"
                onClick={handleChangePassword}
                disabled={
                  changingPw ||
                  !pwData.old_password ||
                  !pwData.new_password ||
                  !pwData.confirm_password ||
                  pwData.new_password !== pwData.confirm_password
                }
              >
                {changingPw ? "Speichern..." : "Speichern"}
              </button>

              <button
                className="pw-cancel-btn"
                onClick={() => setShowChangePw(false)}
              >
                Abbrechen
              </button>
            </div>
          </div>
        </div>
      )}
      <footer className="home-footer">
        <div className="home-footer-left">
          <span className="home-footer-app">Scanventory</span>
          <span className="home-footer-sep">-</span>
          <span className="home-footer-version">v1.2.0</span>
        </div>

        <div className="home-footer-right">
          <span>Jascha Bucher</span>
          <span className="home-footer-sep">-</span>
          <span>{new Date().getFullYear()}</span>
        </div>
      </footer>
    </div>
  );
}

export default Home;
