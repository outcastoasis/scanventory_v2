import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowsRotate, faCalendarDay, faCalendarDays, faCheck, faChevronLeft,
  faChevronRight, faClock, faClockRotateLeft, faMagnifyingGlass, faPen,
  faPlus, faRightFromBracket, faRightToBracket, faSpinner, faUser,
  faUserCheck, faXmark, faCircleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import useMobileReservations from "../hooks/useMobileReservations";
import MobileLoginDialog from "../components/MobileLoginDialog";
import MobileReservationDialog from "../components/MobileReservationDialog";
import {
  canCreateReservation, canEditReservation, formatDay, formatReservationRange,
  isDateKey, isOwnReservation, overlapsDay, reservationStatus, selectReservations,
  shiftDay, userLabel,
} from "../utils/mobileReservations";
import "../styles/MobileToday.css";

const statusLabels = { current: "Laufend", upcoming: "Geplant", past: "Beendet" };
const statusIcons = { current: faClock, upcoming: faCalendarDays, past: faCheck };
const returnScrollKey = "scanventory:mobile:return";

function IconButton({ icon, label, className = "", ...props }) {
  return <button type="button" className={`mobile-icon-button ${className}`} aria-label={label} title={label} {...props}><FontAwesomeIcon icon={icon} /></button>;
}

function ReservationCard({ reservation, user, permissions, now, grouped, includeDate, onOpen }) {
  const status = reservationStatus(reservation, now);
  const own = isOwnReservation(reservation, user);
  const editable = canEditReservation(reservation, user, permissions);
  const tool = reservation.tool?.name || reservation.tool?.qr_code || "Werkzeug";
  return <li>
    <button type="button" className={`mobile-reservation is-${status}`} onClick={() => onOpen(reservation)} aria-label={`${tool}, ${reservation.tool?.qr_code || ""}, ${own ? "eigene Reservation, " : ""}${userLabel(reservation.user)}, ${formatReservationRange(reservation, true)}, ${statusLabels[status]}, ${editable ? "bearbeiten" : "Details"}`}>
      <span className="mobile-card-top">
        <span className="mobile-card-title">{tool}</span>
        <FontAwesomeIcon icon={editable ? faPen : faChevronRight} className="mobile-card-action" />
      </span>
      <span className="mobile-card-code">{reservation.tool?.qr_code}</span>
      <span className="mobile-card-person" title={own ? "Eigene Reservation" : undefined}>
        <FontAwesomeIcon icon={own ? faUserCheck : faUser} />
        {own && <span className="mobile-sr-only">Eigene Reservation: </span>}
        <span>{userLabel(reservation.user)}</span>
      </span>
      <span className="mobile-card-time"><FontAwesomeIcon icon={faClock} /><span>{formatReservationRange(reservation, includeDate)}</span></span>
      {!grouped && <span className="mobile-card-status"><FontAwesomeIcon icon={statusIcons[status]} /> {statusLabels[status]}</span>}
    </button>
  </li>;
}

export default function MobileToday() {
  const data = useMobileReservations();
  const { session, now } = data;
  const user = session?.user;
  const permissions = session?.permissions;
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [showLogin, setShowLogin] = useState(false);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState("");
  const restoreScroll = useRef(null);
  const today = now.slice(0, 10);
  const day = isDateKey(params.get("date")) ? params.get("date") : today;
  const mine = params.get("view") === "mine" && !!user;
  const search = params.get("q") || "";
  const historyOpen = params.get("history") === "1";
  const grouped = mine || day === today;

  const updateParams = (changes) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      Object.entries(changes).forEach(([key, value]) => value && !(key === "date" && value === today) ? next.set(key, value) : next.delete(key));
      return next;
    }, { replace: true });
    setNotice("");
  };

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(returnScrollKey) || "null");
      if (saved?.url === `${location.pathname}${location.search}`) restoreScroll.current = saved.scroll;
      sessionStorage.removeItem(returnScrollKey);
    } catch { /* An unavailable session store must not prevent navigation. */ }
    // Restore only on entry, never on filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (data.loading || data.sessionLoading || data.error || restoreScroll.current == null) return;
    const scroll = restoreScroll.current;
    restoreScroll.current = null;
    const frame = requestAnimationFrame(() => window.scrollTo(0, scroll));
    return () => cancelAnimationFrame(frame);
  }, [data.loading, data.sessionLoading, data.error]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const filtered = useMemo(() => selectReservations(data.reservations, { day, mine, user, search, now }), [data.reservations, day, mine, user, search, now]);
  const groups = grouped ? ["current", "upcoming", "past"].map((status) => ({ status, items: filtered.filter((item) => reservationStatus(item, now) === status) })) : [{ status: null, items: filtered }];

  const createReservation = () => {
    const url = `${location.pathname}${location.search}`;
    try { sessionStorage.setItem(returnScrollKey, JSON.stringify({ url, scroll: window.scrollY })); } catch { /* Navigation also works without session storage. */ }
    navigate(`/reservations/manual?return=${encodeURIComponent(url)}`);
  };

  const saved = (action, updated) => {
    data.applyChange(updated, action === "deleted");
    setSelected(null);
    setNotice(action === "deleted" ? "Reservation gelöscht." : !mine && !overlapsDay(updated, day) ? "Gespeichert · an diesem Tag nicht mehr sichtbar." : "Gespeichert.");
  };

  const cards = (items) => <ul className="mobile-reservation-list">{items.map((reservation) => <ReservationCard key={reservation.id} reservation={reservation} user={user} permissions={permissions} now={now} grouped={grouped} includeDate={mine} onOpen={setSelected} />)}</ul>;

  return <div className="mobile-page">
    <header className="mobile-header">
      <h1>Reservationen</h1>
      <div className="mobile-account">
        {user ? <>
          <span className="mobile-account-name" title={userLabel(user)}>{user.username}</span>
          <IconButton icon={faRightFromBracket} label="Abmelden" onClick={() => { data.logout(); updateParams({ view: null, own: null, history: null }); }} />
        </> : data.sessionLoading ? <span role="status" aria-label="Anmeldung wird geprüft"><FontAwesomeIcon icon={faSpinner} spin /></span> : <button className="mobile-login-button" type="button" onClick={() => setShowLogin(true)}><FontAwesomeIcon icon={faRightToBracket} /> Anmelden</button>}
      </div>
    </header>
    <main className="mobile-content">
      {user && <div className="mobile-view-tabs" role="group" aria-label="Reservationsansicht">
        <button type="button" className={!mine ? "is-selected" : ""} aria-pressed={!mine} onClick={() => updateParams({ view: null, own: null })}><FontAwesomeIcon icon={faCalendarDay} /> Alle</button>
        <button type="button" className={mine ? "is-selected" : ""} aria-pressed={mine} onClick={() => updateParams({ view: "mine", own: null })}><FontAwesomeIcon icon={faUserCheck} /> Meine</button>
        {canCreateReservation(user, permissions) && <IconButton icon={faPlus} label="Reservation erstellen" className="mobile-create" onClick={createReservation} />}
      </div>}

      {!mine && <div className="mobile-date-nav">
        <IconButton icon={faChevronLeft} label="Vorheriger Tag" onClick={() => updateParams({ date: shiftDay(day, -1) })} />
        <div className="mobile-date-picker">
          <label htmlFor="mobile-day"><FontAwesomeIcon icon={faCalendarDays} /><span>{day === today ? "Heute" : formatDay(day)}<small>{day === today ? formatDay(day) : day.slice(0, 4)}</small></span></label>
          <input id="mobile-day" type="date" value={day} aria-label="Datum wählen" onChange={(event) => { if (isDateKey(event.target.value)) updateParams({ date: event.target.value }); }} />
        </div>
        <IconButton icon={faChevronRight} label="Nächster Tag" onClick={() => updateParams({ date: shiftDay(day, 1) })} />
        <IconButton icon={faCalendarDay} label="Heute anzeigen" disabled={day === today} onClick={() => updateParams({ date: null })} />
      </div>}

      <div className="mobile-search-row">
        <div className="mobile-search"><FontAwesomeIcon icon={faMagnifyingGlass} /><input type="search" aria-label="Reservationen suchen" placeholder="Suchen" value={search} onChange={(event) => updateParams({ q: event.target.value })} />{search && <IconButton icon={faXmark} label="Suche leeren" onClick={() => updateParams({ q: null })} />}</div>
      </div>

      {data.sessionError && <div className="mobile-message mobile-message-error" role="alert"><FontAwesomeIcon icon={faCircleExclamation} /><span>{data.sessionError}</span>{data.sessionError === "Bitte erneut anmelden." ? <IconButton icon={faRightToBracket} label="Anmelden" onClick={() => setShowLogin(true)} /> : <IconButton icon={faArrowsRotate} label="Berechtigungen erneut laden" onClick={data.refreshSession} />}</div>}
      {data.error && <div className="mobile-message mobile-message-error" role="alert"><FontAwesomeIcon icon={faCircleExclamation} /><span>{data.error}</span><IconButton icon={faArrowsRotate} label="Erneut laden" onClick={data.refresh} /></div>}

      {data.loading ? <div className="mobile-empty" role="status"><FontAwesomeIcon icon={faSpinner} spin /> Laden…</div> : filtered.length === 0 ? !data.error && <p className="mobile-empty">{search ? "Keine passenden Reservationen." : mine ? "Keine eigenen Reservationen." : "Keine Reservationen an diesem Tag."}</p> : groups.map(({ status, items }) => {
        if (!items.length) return null;
        if (mine && status === "past") return <section className="mobile-group" key={status}>
          <button type="button" className="mobile-history-toggle" aria-expanded={historyOpen} aria-controls="mobile-history" onClick={() => updateParams({ history: historyOpen ? null : "1" })}><FontAwesomeIcon icon={faClockRotateLeft} /><span>Beendet</span><span className="mobile-count">{items.length}</span><FontAwesomeIcon icon={faChevronRight} rotation={historyOpen ? 90 : undefined} /></button>
          <div id="mobile-history" hidden={!historyOpen}>{historyOpen && cards(items)}</div>
        </section>;
        return <section className="mobile-group" key={status || "day"}>
          {status && <h2><FontAwesomeIcon icon={statusIcons[status]} /> {status === "upcoming" && !mine ? "Später heute" : statusLabels[status]}<span className="mobile-count">{items.length}</span></h2>}
          {cards(items)}
        </section>;
      })}
    </main>
    {notice && <div className="mobile-toast" role="status"><FontAwesomeIcon icon={faCheck} /> {notice}</div>}
    {showLogin && <MobileLoginDialog onClose={() => setShowLogin(false)} onLogin={async (credentials, remember) => { await data.login(credentials, remember); setShowLogin(false); }} />}
    {selected && <MobileReservationDialog key={selected.id} reservation={selected} currentUser={user} permissions={permissions} onClose={() => setSelected(null)} onSaved={saved} onSessionExpired={data.expireSession} />}
  </div>;
}
