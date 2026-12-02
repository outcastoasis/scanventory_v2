const timeZone = "Europe/Zurich";
const zurichClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function zurichNow(date = new Date()) {
  const parts = Object.fromEntries(zurichClock.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

// The existing API sends Zurich wall times without an offset.
export function reservationTime(value) {
  if (!value) return "";
  const text = String(value).replace(" ", "T");
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(text)) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? "" : zurichNow(date);
  }
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text)
    ? `${text.slice(0, 16)}:${text.slice(17, 19) || "00"}` : "";
}

export function isDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function shiftDay(day, amount) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function reservationStatus(reservation, now = zurichNow()) {
  const start = reservationTime(reservation.start);
  const end = reservationTime(reservation.end);
  if (!start || !end) return "past";
  if (end <= now) return "past";
  return start <= now ? "current" : "upcoming";
}

export function overlapsDay(reservation, day) {
  const start = reservationTime(reservation.start);
  const end = reservationTime(reservation.end);
  return !!start && !!end && start < `${shiftDay(day, 1)}T00:00:00` && end > `${day}T00:00:00`;
}

export function isOwnReservation(reservation, user) {
  return user?.id != null && reservation.user?.id != null && String(reservation.user.id) === String(user.id);
}

export function canEditReservation(reservation, user, permissions = {}) {
  if (user?.id == null) return false;
  return permissions.edit_reservations === "true" ||
    (permissions.edit_reservations === "self_only" && isOwnReservation(reservation, user));
}

export function canCreateReservation(user, permissions = {}) {
  return user?.id != null && ["true", "self_only"].includes(permissions.create_reservations);
}

export function userLabel(user) {
  return [user?.first_name, user?.last_name].filter(Boolean).join(" ") || user?.username || "Unbekannt";
}

export function selectReservations(reservations, { day, mine = false, ownOnly = false, user, search = "", now = zurichNow() }) {
  const term = search.trim().toLocaleLowerCase("de-CH");
  const rank = { current: 0, upcoming: 1, past: 2 };
  return reservations.filter((reservation) => {
    if (!reservationTime(reservation.start) || !reservationTime(reservation.end)) return false;
    if ((mine || ownOnly) && !isOwnReservation(reservation, user)) return false;
    if (!mine && !overlapsDay(reservation, day)) return false;
    return !term || [reservation.tool?.name, reservation.tool?.qr_code, userLabel(reservation.user), reservation.user?.username]
      .filter(Boolean).join(" ").toLocaleLowerCase("de-CH").includes(term);
  }).sort((a, b) => {
    const statusA = reservationStatus(a, now);
    const statusB = reservationStatus(b, now);
    if (mine || day === now.slice(0, 10)) {
      const statusOrder = rank[statusA] - rank[statusB];
      if (statusOrder) return statusOrder;
      if (statusA === "past") return reservationTime(b.end).localeCompare(reservationTime(a.end));
    }
    return reservationTime(a.start).localeCompare(reservationTime(b.start)) || String(a.id).localeCompare(String(b.id));
  });
}

export function formatDay(day, options = {}) {
  return new Intl.DateTimeFormat("de-CH", {
    timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit", ...options,
  }).format(new Date(`${day}T12:00:00Z`));
}

export function formatReservationRange(reservation, includeDate = false) {
  const start = reservationTime(reservation.start);
  const end = reservationTime(reservation.end);
  if (!start || !end) return "Zeitraum unbekannt";
  if (start.slice(0, 10) === end.slice(0, 10)) {
    const [year, month, day] = start.slice(0, 10).split("-");
    return `${includeDate ? `${day}.${month}.${year} · ` : ""}${start.slice(11, 16)}–${end.slice(11, 16)}`;
  }
  const shortDate = (time) => {
    const [year, month, day] = time.slice(0, 10).split("-");
    return `${day}.${month}.${includeDate || start.slice(0, 4) !== end.slice(0, 4) ? year : ""} ${time.slice(11, 16)}`;
  };
  return `${shortDate(start)} – ${shortDate(end)}`;
}
