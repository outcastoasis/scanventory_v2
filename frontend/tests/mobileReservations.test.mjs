import test from "node:test";
import assert from "node:assert/strict";
import {
  canCreateReservation, canEditReservation, formatReservationRange, isDateKey,
  isOwnReservation, overlapsDay, reservationStatus, reservationTime,
  selectReservations, shiftDay, zurichNow,
} from "../src/utils/mobileReservations.js";

const user = { id: 7 };
const now = "2026-12-02T12:00:00";
const reservation = (id, start, end, owner = 7, name = `Werkzeug ${id}`) => ({
  id, start, end, user: { id: owner, username: owner === 7 ? "anna" : "ben", first_name: owner === 7 ? "Anna" : "Ben", last_name: "Muster" },
  tool: { name, qr_code: `tool${id}` },
});
const past = reservation(1, "2026-12-02 08:00", "2026-12-02 10:00");
const active = reservation(2, "2026-12-01 08:00", "2026-12-03 10:00");
const later = reservation(3, "2026-12-02 14:00", "2026-12-02 16:00", 8);
const future = reservation(4, "2027-01-04 09:00", "2027-01-04 16:00");
const older = reservation(5, "2026-11-28 09:00", "2026-11-28 16:00");
const entries = [future, older, later, past, active];

test("edit and create rights follow configured values, independent of role names", () => {
  for (const role of ["guest", "user", "supervisor", "admin"]) {
    const person = { id: "7", role };
    assert.equal(canEditReservation(past, person, { edit_reservations: "self_only" }), true);
    assert.equal(canEditReservation(later, person, { edit_reservations: "self_only" }), false);
    assert.equal(canEditReservation(later, person, { edit_reservations: "true" }), true);
    assert.equal(canEditReservation(past, person, { edit_reservations: "false" }), false);
    assert.equal(canEditReservation(past, person), false);
    assert.equal(canCreateReservation(person, { create_reservations: "false" }), false);
    assert.equal(canCreateReservation(person, { create_reservations: "self_only" }), true);
  }
  assert.equal(canEditReservation(past, null, { edit_reservations: "true" }), false);
  assert.equal(canCreateReservation(null, { create_reservations: "true" }), false);
  assert.equal(isOwnReservation({ user: {} }, {}), false);
});

test("expired reservations remain editable and can become active after extending", () => {
  assert.equal(reservationStatus(past, now), "past");
  assert.equal(canEditReservation(past, user, { edit_reservations: "self_only" }), true);
  assert.equal(reservationStatus({ ...past, end: "2026-12-03 18:00" }, now), "current");
});

test("day selection includes multi-day reservations with exclusive midnight end", () => {
  assert.equal(overlapsDay(active, "2026-12-02"), true);
  assert.equal(overlapsDay(active, "2026-12-03"), true);
  assert.equal(overlapsDay(active, "2026-12-04"), false);
  const midnight = reservation(6, "2026-12-01 20:00", "2026-12-02 00:00");
  assert.equal(overlapsDay(midnight, "2026-12-01"), true);
  assert.equal(overlapsDay(midnight, "2026-12-02"), false);
});

test("today prioritizes active, then upcoming, then ended entries", () => {
  assert.deepEqual(selectReservations(entries, { day: "2026-12-02", user, now }).map((item) => item.id), [2, 3, 1]);
  assert.deepEqual(selectReservations(entries, { day: "2026-12-02", user, ownOnly: true, now }).map((item) => item.id), [2, 1]);
});

test("mine is independent of the selected day and retains ended reservations", () => {
  assert.deepEqual(selectReservations(entries, { day: "2026-12-02", user, mine: true, now }).map((item) => item.id), [2, 4, 1, 5]);
  assert.deepEqual(selectReservations(entries, { day: "2026-12-02", mine: true, now }), []);
});

test("search matches name, tool code and account; it never bypasses ownership", () => {
  for (const search of [" Werkzeug 3 ", "TOOL3", "ben", "Ben Muster"]) {
    assert.deepEqual(selectReservations(entries, { day: "2026-12-02", user, search, now }).map((item) => item.id), [3]);
    assert.deepEqual(selectReservations(entries, { day: "2026-12-02", user, ownOnly: true, search, now }), []);
  }
});

test("status uses actual now even when inspecting another day", () => {
  assert.equal(reservationStatus(active, now), "current");
  assert.equal(reservationStatus(future, now), "upcoming");
  assert.equal(reservationStatus(past, now), "past");
  assert.equal(reservationStatus(past, "2026-12-02T10:00:00"), "past");
  assert.equal(reservationStatus(past, "2026-12-02T08:00:00"), "current");
});

test("Zurich dates do not depend on browser timezone, including summer and midnight", () => {
  assert.equal(zurichNow(new Date("2026-12-02T23:30:00Z")), "2026-12-03T00:30:00");
  assert.equal(zurichNow(new Date("2026-07-02T22:30:00Z")), "2026-07-03T00:30:00");
  assert.equal(reservationTime("2026-12-02 08:30"), "2026-12-02T08:30:00");
  assert.equal(reservationTime("2026-12-02T07:30:00Z"), "2026-12-02T08:30:00");
  assert.equal(reservationTime("2026-07-02T08:30:00+02:00"), "2026-07-02T08:30:00");
});

test("calendar navigation handles year, leap day and daylight-saving boundaries", () => {
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2028-03-01", -1), "2028-02-29");
  assert.equal(shiftDay("2026-03-29", 1), "2026-03-30");
  assert.equal(shiftDay("2026-10-25", -1), "2026-10-24");
  for (const day of ["2026-02-30", "2026-13-01", "bad", null]) assert.equal(isDateKey(day), false);
  assert.equal(isDateKey("2028-02-29"), true);
});

test("cross-day personal overview includes dates; same-day view stays compact", () => {
  assert.equal(formatReservationRange(past), "08:00–10:00");
  assert.equal(formatReservationRange(future, true), "04.01.2027 · 09:00–16:00");
  assert.equal(formatReservationRange(active), "01.12. 08:00 – 03.12. 10:00");
  assert.equal(formatReservationRange(active, true), "01.12.2026 08:00 – 03.12.2026 10:00");
  assert.equal(formatReservationRange(reservation(6, "2026-12-31 08:00", "2027-01-02 18:00")), "31.12.2026 08:00 – 02.01.2027 18:00");
});

test("invalid API timestamps cannot break list sorting or filtering", () => {
  assert.equal(reservationTime("not a date"), "");
  assert.deepEqual(selectReservations([{ id: 1, start: null, end: "bad" }], { day: "2026-12-02", now }), []);
});
