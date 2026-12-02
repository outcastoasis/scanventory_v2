import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faCircleExclamation, faSpinner, faTrashCan, faUser, faClock } from "@fortawesome/free-solid-svg-icons";
import MobileDialog from "./MobileDialog";
import { reservationTime, userLabel, canEditReservation } from "../utils/mobileReservations";
import { getToken } from "../utils/authUtils";

const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export default function MobileReservationDialog({ reservation, currentUser, permissions, onClose, onSaved, onSessionExpired }) {
  const [start, setStart] = useState(reservationTime(reservation.start).slice(0, 16));
  const [end, setEnd] = useState(reservationTime(reservation.end).slice(0, 16));
  const [note, setNote] = useState(reservation.note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const confirmation = useRef(null);
  const editable = canEditReservation(reservation, currentUser, permissions);
  const dirty = start !== reservationTime(reservation.start).slice(0, 16) ||
    end !== reservationTime(reservation.end).slice(0, 16) || note !== (reservation.note || "");

  useEffect(() => {
    if (confirmDelete || confirmDiscard) confirmation.current?.querySelector("button")?.focus();
  }, [confirmDelete, confirmDiscard]);

  const close = () => {
    if (busy) return;
    if (dirty) { setConfirmDelete(false); setConfirmDiscard(true); }
    else onClose();
  };

  const mutate = async (method) => {
    if (busy || !editable) return;
    if (method === "PATCH" && (!start || !end || start >= end)) {
      setError("Das Ende muss nach dem Start liegen.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const token = getToken();
      if (!token) { onSessionExpired(); throw new Error("Bitte erneut anmelden."); }
      const response = await fetch(`${API_URL}/api/reservations/${reservation.id}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        // Preserve the API's existing Zurich local-time contract.
        ...(method === "PATCH" ? { body: JSON.stringify({ start_time: start, end_time: end, note }) } : {}),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) onSessionExpired();
        throw new Error(data.error || "Änderung fehlgeschlagen.");
      }
      onSaved(method === "DELETE" ? "deleted" : "saved", { ...reservation, start, end, note });
    } catch (cause) {
      setError(cause.name === "TimeoutError" ? "Zeitüberschreitung. Bitte erneut versuchen." : cause.name === "TypeError" ? "Verbindung fehlgeschlagen." : cause.message || "Änderung fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <MobileDialog title={editable ? "Reservation bearbeiten" : "Reservation"} onClose={close} busy={busy}>
      <form className="mobile-dialog-form" onSubmit={(event) => { event.preventDefault(); mutate("PATCH"); }}>
        <div className="mobile-dialog-body">
          <div className="mobile-reservation-context">
            <h3>{reservation.tool?.name || reservation.tool?.qr_code}</h3>
            <span className="mobile-tool-code">{reservation.tool?.qr_code}</span>
            <p><FontAwesomeIcon icon={faUser} /> {userLabel(reservation.user)}</p>
          </div>
          <div className="mobile-field-heading"><FontAwesomeIcon icon={faClock} /> Zeitraum <span>Zürich</span></div>
          <label className="mobile-field" htmlFor="mobile-start">Von
            <input id="mobile-start" type="datetime-local" value={start} onChange={(event) => { setStart(event.target.value); setError(""); }} required readOnly={!editable} disabled={busy} />
          </label>
          <label className="mobile-field" htmlFor="mobile-end">Bis
            <input id="mobile-end" type="datetime-local" value={end} onChange={(event) => { setEnd(event.target.value); setError(""); }} required readOnly={!editable} disabled={busy} />
          </label>
          {(editable || note) && <label className="mobile-field" htmlFor="mobile-note">Notiz
            <textarea id="mobile-note" rows={3} value={note} onChange={(event) => setNote(event.target.value)} readOnly={!editable} disabled={busy} />
          </label>}
          {error && <p role="alert" className="mobile-error"><FontAwesomeIcon icon={faCircleExclamation} /> {error}</p>}
          {confirmDiscard && <div ref={confirmation} className="mobile-confirm" role="alert">
            <p>Änderungen verwerfen?</p>
            <div>
              <button type="button" onClick={() => setConfirmDiscard(false)}>Weiter bearbeiten</button>
              <button type="button" className="mobile-danger" onClick={onClose}>Verwerfen</button>
            </div>
          </div>}
          {confirmDelete && <div ref={confirmation} className="mobile-confirm" role="alert">
            <p>Reservation löschen?</p>
            <div>
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Abbrechen</button>
              <button type="button" className="mobile-danger" disabled={busy} onClick={() => mutate("DELETE")}><FontAwesomeIcon icon={faTrashCan} /> Löschen</button>
            </div>
          </div>}
        </div>
        {editable && <footer className="mobile-dialog-actions">
          <button type="button" className="mobile-icon-button mobile-delete" aria-label="Reservation löschen" title="Reservation löschen" disabled={busy} onClick={() => { setConfirmDelete(true); setConfirmDiscard(false); }}><FontAwesomeIcon icon={faTrashCan} /></button>
          <button type="submit" className="mobile-primary" disabled={busy || !dirty || confirmDelete || confirmDiscard}>
            <FontAwesomeIcon icon={busy ? faSpinner : faCheck} spin={busy} /> Speichern
          </button>
        </footer>}
      </form>
    </MobileDialog>
  );
}
