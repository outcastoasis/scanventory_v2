import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faEye, faEyeSlash, faRightToBracket, faSpinner } from "@fortawesome/free-solid-svg-icons";
import MobileDialog from "./MobileDialog";

export default function MobileLoginDialog({ onClose, onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [help, setHelp] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try { await onLogin({ username, password }, remember); }
    catch (cause) { setError(cause.name === "TimeoutError" ? "Keine Antwort vom Server." : cause.name === "TypeError" ? "Verbindung fehlgeschlagen." : cause.message || "Anmelden fehlgeschlagen."); }
    finally { setBusy(false); }
  };

  return <MobileDialog title="Anmelden" onClose={onClose} busy={busy} compact>
    <form className="mobile-dialog-form" onSubmit={submit}>
      <div className="mobile-dialog-body">
        <label className="mobile-field" htmlFor="mobile-username">Benutzername
          <input id="mobile-username" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={username} onChange={(event) => setUsername(event.target.value)} required readOnly={busy} />
        </label>
        <label className="mobile-field" htmlFor="mobile-password">Passwort</label>
        <div className="mobile-password-field">
          <input id="mobile-password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" enterKeyHint="go" value={password} onChange={(event) => setPassword(event.target.value)} required readOnly={busy} aria-invalid={!!error} aria-describedby={error ? "mobile-login-error" : undefined} />
          <button type="button" className="mobile-icon-button" aria-label={visible ? "Passwort verbergen" : "Passwort anzeigen"} onClick={() => setVisible(!visible)}><FontAwesomeIcon icon={visible ? faEyeSlash : faEye} /></button>
        </div>
        <label className="mobile-remember"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} disabled={busy} /> Login merken</label>
        {error && <p className="mobile-error" id="mobile-login-error" role="alert">{error}</p>}
        <button type="button" className="mobile-help" aria-expanded={help} onClick={() => setHelp(!help)}>Passwort vergessen?</button>
        {help && <p className="mobile-help-text">Bitte beim Systemadministrator zurücksetzen lassen.</p>}
      </div>
      <footer className="mobile-dialog-actions"><button type="submit" className="mobile-primary" disabled={busy}><FontAwesomeIcon icon={busy ? faSpinner : faRightToBracket} spin={busy} /> Anmelden</button></footer>
    </form>
  </MobileDialog>;
}
