import tzLookup from "tz-lookup";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export function timeZoneForVenue(latitudeE6: number, longitudeE6: number) {
  if (
    !Number.isInteger(latitudeE6) || Math.abs(latitudeE6) > 90_000_000 ||
    !Number.isInteger(longitudeE6) || Math.abs(longitudeE6) > 180_000_000
  ) {
    throw new RangeError("Invalid venue coordinates");
  }
  return tzLookup(latitudeE6 / 1e6, longitudeE6 / 1e6);
}

function civilDate(year: number, month: number, day: number) {
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  return value;
}

function readOffset(formatter: Intl.DateTimeFormat, instant: number) {
  const zone = formatter.formatToParts(instant).find((part) => part.type === "timeZoneName")?.value;
  if (!zone) throw new RangeError("No time-zone offset returned");
  if (zone === "GMT") return 0;
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/.exec(zone);
  if (!match) throw new RangeError(`Unsupported time-zone offset ${zone}`);
  const seconds = Number(match[2]) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0);
  return match[1] === "+" ? seconds : -seconds;
}

function resolveBoundary(formatter: Intl.DateTimeFormat, wallTime: number) {
  const candidates = new Set<number>();
  for (let delta = -36; delta <= 36; delta += 6) {
    const offset = readOffset(formatter, wallTime + delta * 3_600_000);
    if (readOffset(formatter, wallTime - offset * 1000) === offset) candidates.add(offset);
  }
  if (candidates.size !== 1) {
    throw new RangeError("This local cutoff is ambiguous or does not exist in the venue time zone");
  }
  const [offset] = candidates;
  return { offset, unix: wallTime / 1000 - offset };
}

export function prepareCalendar(showDate: number, venueTimeZone: string, onlineMinute: number | null = null) {
  if (!Number.isInteger(showDate) || showDate < 10101 || showDate > 99991231) {
    throw new RangeError("Use a Gregorian show date in YYYYMMDD form");
  }
  const minute = onlineMinute ?? 900;
  if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) {
    throw new RangeError("The online cutoff must be a minute on the show date");
  }
  const year = Math.floor(showDate / 10000);
  const month = Math.floor(showDate / 100) % 100;
  const day = showDate % 100;
  const show = civilDate(year, month, day);
  if (show.getUTCFullYear() !== year || show.getUTCMonth() !== month - 1 || show.getUTCDate() !== day) {
    throw new RangeError("Invalid Gregorian show date");
  }
  const previousMonth = civilDate(year, month - 2, 0).getUTCDate();
  const booking = civilDate(year, month - 3, Math.min(day, previousMonth));
  const wallTimes = [
    booking.getTime(),
    show.getTime() - 60 * DAY_MS,
    show.getTime() + minute * MINUTE_MS,
    show.getTime(),
    show.getTime() + DAY_MS,
    show.getTime() + 3 * DAY_MS,
  ];
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: venueTimeZone, timeZoneName: "longOffset" });
  const times = wallTimes.map((wallTime) => resolveBoundary(formatter, wallTime));
  const [bookingCutoff, targetCutoff, onlineClose, showStart, showEnd, finalizeAt] = times.map((time) => time.unix);
  return {
    showDate,
    venueTimeZone,
    onlineMinute,
    utcOffsets: times.map((time) => time.offset),
    bookingCutoff,
    targetCutoff,
    onlineClose,
    showStart,
    showEnd,
    finalizeAt,
  };
}
