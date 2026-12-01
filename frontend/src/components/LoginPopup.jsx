import { useEffect, useRef, useState } from "react";
import { faEye, faEyeSlash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import "../styles/LoginPopup.css";
import "../styles/Home.css";

export default function LoginPopup({
  open,
  onClose,
  loginData,
  setLoginData,
  rememberMe,
  setRememberMe,
  onLogin,
}) {
  const [pwVisible, setPwVisible] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const userRef = useRef(null);
  const passwordRef = useRef(null);

  useEffect(() => {
    if (open) {
      setPwVisible(false);
      setError("");
      const timeout = setTimeout(() => userRef.current?.focus(), 0);
      return () => clearTimeout(timeout);
    }
  }, [open]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await onLogin();
    } catch {
      setError(
        "Bitte Benutzername und Passwort prüfen und erneut versuchen.",
      );
      passwordRef.current?.focus();
      passwordRef.current?.select();
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="pw-overlay login-overlay">
      <div
        className="pw-modal login-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
      >
        <div className="login-modal-head">
          <h3 id="login-title">Anmelden</h3>
        </div>

        <form
          className="login-form"
          autoComplete="on"
          onSubmit={handleSubmit}
          aria-busy={submitting}
        >
          <input
            ref={userRef}
            id="login-username"
            name="username"
            type="text"
            placeholder="Benutzername"
            value={loginData.username}
            onChange={(e) =>
              setLoginData({ ...loginData, username: e.target.value })
            }
            autoComplete="username"
            enterKeyHint="next"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={submitting}
          />

          <div className="pw-field">
            <input
              ref={passwordRef}
              id="login-password"
              name="password"
              type={pwVisible ? "text" : "password"}
              placeholder="Passwort"
              value={loginData.password}
              onChange={(e) =>
                setLoginData({ ...loginData, password: e.target.value })
              }
              autoComplete="current-password"
              enterKeyHint="go"
              readOnly={submitting}
              aria-invalid={!!error}
              aria-describedby={error ? "login-error" : undefined}
            />

            <button
              type="button"
              className="pw-eye-btn"
              onClick={() => setPwVisible((s) => !s)}
              aria-label={
                pwVisible ? "Passwort verbergen" : "Passwort anzeigen"
              }
              title={pwVisible ? "Verbergen" : "Anzeigen"}
              tabIndex={-1}
            >
              <FontAwesomeIcon icon={pwVisible ? faEyeSlash : faEye} />
            </button>
          </div>

          {error && (
            <p id="login-error" className="pw-error" role="alert">
              <strong>Login fehlgeschlagen</strong>
              {error}
            </p>
          )}

          <div className="forgot-password-wrapper login-forgot">
            <span className="forgot-password-text">Passwort vergessen?</span>
            <div className="forgot-password-tooltip">
              Melden Sie sich beim Systemadministrator, um Ihr Passwort
              zurückzusetzen.
            </div>
          </div>

          <label className="remember-me login-remember">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={() => setRememberMe(!rememberMe)}
            />
            Login merken
          </label>

          <div className="pw-buttons login-buttons">
            <button
              className="pw-save-btn"
              type="submit"
              disabled={submitting}
            >
              {submitting ? "Anmelden..." : "Login"}
            </button>

            <button
              className="pw-cancel-btn"
              type="button"
              onClick={onClose}
              disabled={submitting}
            >
              Abbrechen
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
