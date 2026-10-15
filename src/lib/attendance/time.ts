/**
 * Time helpers for attendance. Two jobs:
 *
 * 1. Show and bucket times in the platform's timezone (Africa/Nairobi, UTC+3,
 *    no DST - the same fixed zone record_clock_event() uses). Server-rendered
 *    pages run in the host's timezone (UTC on most hosts), so a bare
 *    toLocaleTimeString() there shows 05:03 for an 08:03 clock-in. Every
 *    attendance time shown to a person goes through formatClockTime().
 *
 * 2. Estimate how far the phone's clock is from the server's, so the clock
 *    widget can show the time that will actually be recorded. The database
 *    clock is the authority; this is only for display and for stamping
 *    offline-queued taps with the best available estimate.
 */

export const APP_TIME_ZONE = "Africa/Nairobi";

/** The device clock is "off" (and worth warning about) beyond this many ms. Mirrors the 120s tolerance in 0032. */
export const CLOCK_SKEW_WARN_MS = 120_000;

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: APP_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const timeWithSecondsFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: APP_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

// en-CA formats as YYYY-MM-DD.
const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "08:03" (or "08:03:12") in Africa/Nairobi, 24-hour, identical on server and client. */
export function formatClockTime(value: string | number | Date, withSeconds = false): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return (withSeconds ? timeWithSecondsFormat : timeFormat).format(date);
}

/** The Africa/Nairobi calendar date, "YYYY-MM-DD" - the same value as attendance_days.work_date. */
export function nairobiDateString(value: string | number | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  return dateFormat.format(date);
}

/** The instant the Africa/Nairobi calendar day containing `value` began. */
export function startOfNairobiDay(value: string | number | Date = new Date()): Date {
  // Nairobi is a fixed +03:00 with no DST, so this is exact.
  return new Date(`${nairobiDateString(value)}T00:00:00+03:00`);
}

export type ClockSyncSample = {
  /** Date.now() just before the request was sent. */
  sentAt: number;
  /** Date.now() just after the response arrived. */
  receivedAt: number;
  /** The server's clock, as epoch ms, from the response. */
  serverTime: number;
};

/**
 * Milliseconds to ADD to Date.now() to get server time (NTP-style: assume the
 * server stamped its answer halfway through the round trip). With several
 * samples the one with the shortest round trip wins - it has the least room
 * for network asymmetry to distort it. Returns null when there is no usable sample.
 */
export function estimateServerOffsetMs(samples: ClockSyncSample[]): number | null {
  let best: { rtt: number; offset: number } | null = null;
  for (const s of samples) {
    const rtt = s.receivedAt - s.sentAt;
    if (!Number.isFinite(rtt) || rtt < 0 || !Number.isFinite(s.serverTime)) continue;
    const offset = s.serverTime - (s.sentAt + rtt / 2);
    if (best === null || rtt < best.rtt) best = { rtt, offset };
  }
  return best ? Math.round(best.offset) : null;
}

/** A human sentence about a phone clock that is off, or null when it is close enough. */
export function describeClockSkew(offsetMs: number): string | null {
  const abs = Math.abs(offsetMs);
  if (abs <= CLOCK_SKEW_WARN_MS) return null;
  const minutes = Math.round(abs / 60_000);
  const label =
    minutes >= 120
      ? `${Math.round(minutes / 60)} hours`
      : minutes === 1
        ? "1 minute"
        : `${minutes} minutes`;
  const direction = offsetMs > 0 ? "behind" : "ahead of";
  return `Your phone's clock is about ${label} ${direction} the real time. Your clock-in is recorded using the server's time, not your phone's.`;
}

/** Why an attendance_events row carries time_flagged = true (0032), in words an admin can act on. */
export function describeTimeFlag(reason: string | null, skewSeconds: number | null): string {
  switch (reason) {
    case "device_clock_skew": {
      if (skewSeconds === null) return "Phone clock was off — the server's time was recorded.";
      const minutes = Math.round(Math.abs(skewSeconds) / 60);
      const size = minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
      return `Phone clock was ${size} ${skewSeconds > 0 ? "ahead" : "behind"} — the server's time was recorded.`;
    }
    case "offline_queued":
      return "Tapped while offline — the phone's time was used. Not independently verified.";
    case "queued_time_rejected":
      return "Offline time wasn't plausible — recorded at the time it reached the server.";
    default:
      return "Time needs review.";
  }
}
