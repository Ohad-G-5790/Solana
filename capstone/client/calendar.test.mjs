import assert from "node:assert/strict";
import test from "node:test";
import { prepareCalendar, timeZoneForVenue } from "./calendar.mjs";

const unix = (iso) => Date.parse(iso) / 1000;

test("Berlin venue location sets the zone and all January cutoffs", () => {
  const zone = timeZoneForVenue(52_520_000, 13_405_000);
  assert.equal(zone, "Europe/Berlin");
  const times = prepareCalendar(20270103, zone);
  assert.equal(times.bookingCutoff, unix("2026-10-02T22:00:00Z"));
  assert.equal(times.targetCutoff, unix("2026-11-03T23:00:00Z"));
  assert.equal(times.onlineClose, unix("2027-01-03T14:00:00Z"));
  assert.equal(times.showStart, unix("2027-01-02T23:00:00Z"));
  assert.equal(times.showEnd, unix("2027-01-03T23:00:00Z"));
  assert.equal(times.finalizeAt, unix("2027-01-05T23:00:00Z"));
});

test("calendar dates follow daylight saving and clamp the booking month", () => {
  const t = prepareCalendar(20270327, "Europe/Berlin", 1020);
  assert.equal(t.finalizeAt - t.showEnd, 47 * 3600);
  assert.equal(t.onlineClose - t.showStart, 17 * 3600);
  assert.equal(prepareCalendar(20270531, "UTC").bookingCutoff, unix("2027-02-28T00:00:00Z"));
});

test("invalid dates, invalid coordinates and ambiguous local cutoffs are rejected", () => {
  assert.throws(() => timeZoneForVenue(91_000_000, 0), RangeError);
  assert.throws(() => prepareCalendar(20270229, "UTC"), RangeError);
  assert.throws(() => prepareCalendar(20271031, "Europe/Berlin", 150), /ambiguous/);
});
