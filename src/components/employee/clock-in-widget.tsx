"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, MapPin, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  enqueueClockAttempt,
  flushClockQueue,
  readQueue,
} from "@/lib/attendance/offline-queue";
import { measureServerOffsetMs } from "@/lib/attendance/server-clock";
import { describeClockSkew, formatClockTime } from "@/lib/attendance/time";
import { nonDeductibleLabel } from "@/lib/attendance/day-display";
import type { LatenessRule } from "@/lib/payroll/deductions";
import { buildLateClockInMessage, pluralMinutes } from "@/lib/payroll/lateness-message";

type ClockResult =
  | {
      success: true;
      status: "on_time" | "late" | null;
      minutes_late: number | null;
      /** Raw minutes from the official start time (Phase 28B); the figure the deduction uses. */
      late_minutes_since_start?: number | null;
      /** Set when the day is non-deductible, e.g. "public_holiday" (Phase 28B). */
      non_deductible_reason?: string | null;
      /** The authoritative time the event was recorded at (0032) — the server's clock for a live tap. */
      recorded_at?: string;
      /** Phase 31: this clock-in belongs to the employee's night shift — never late, no attendance row. */
      night_shift?: boolean;
      /** True when this tap had already been recorded (a retry or an accidental double-tap). */
      duplicate?: boolean;
    }
  | { success: false; reason: string; distance_meters?: number; radius_meters?: number };

const REASON_MESSAGE: Record<string, string> = {
  no_work_location_assigned:
    "You don't have a work location assigned yet. Contact your administrator.",
  work_location_inactive: "Your assigned work location is currently inactive.",
  account_inactive: "Your account is inactive. Contact your administrator.",
  invalid_event_type: "Something went wrong — please try again.",
  server_error: "Something went wrong on our end — please try again.",
  not_authenticated: "You've been signed out. Sign in again to clock in.",
};

const CLOCK_RESYNC_MS = 5 * 60_000;

/** The tap's timestamp: the phone's clock corrected by the last measured server offset. */
function stampTap(offsetMs: number | null): string {
  return new Date(Date.now() + (offsetMs ?? 0)).toISOString();
}

function oppositeOf(type: "clock_in" | "clock_out") {
  return type === "clock_in" ? "clock_out" : "clock_in";
}

export function ClockInWidget({
  nextEventType,
  locationName,
  latenessRule,
  dailyWage,
  employeeId,
}: {
  nextEventType: "clock_in" | "clock_out";
  locationName: string | null;
  /** The organisation's first-block rule, for the live "KES x will be deducted" message. */
  latenessRule: LatenessRule;
  /** Base salary ÷ working days per month; null when it can't be previewed. */
  dailyWage: number | null;
  /** Scopes the offline queue to this person, so a shared phone can't submit someone else's tap. */
  employeeId: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{
    tone: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);

  // What the button will do next. Starts from the server's view of today, but
  // flips locally the moment a tap is recorded or queued, so it is right even
  // before the page data refreshes (and while offline).
  const [localNext, setLocalNext] = useState(nextEventType);
  const [seenNext, setSeenNext] = useState(nextEventType);
  if (seenNext !== nextEventType) {
    // The page's server data changed (after router.refresh()): take its word again.
    setSeenNext(nextEventType);
    setLocalNext(nextEventType);
  }

  // Milliseconds to add to Date.now() to get database time; null = not measured
  // (offline / not yet synced). The ref lets the tap handler read the latest value.
  const [offsetMs, setOffsetMs] = useState<number | null>(null);
  const offsetRef = useRef<number | null>(null);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    function syncClock() {
      measureServerOffsetMs().then((offset) => {
        if (cancelled || offset === null) return;
        offsetRef.current = offset;
        setOffsetMs(offset);
      });
    }

    function syncQueue() {
      flushClockQueue(employeeId).then((result) => {
        if (cancelled) return;
        const queue = readQueue(employeeId);
        setQueuedCount(queue.length);
        // Taps still waiting on the server decide what the button does next.
        if (queue.length) setLocalNext(oppositeOf(queue[queue.length - 1].eventType));
        if (result.synced > 0) router.refresh();
        if (result.expired > 0) {
          setMessage({
            tone: "error",
            text: `${result.expired === 1 ? "A clock event" : `${result.expired} clock events`} from over 24 hours ago couldn't be synced. Ask your administrator to add ${result.expired === 1 ? "it" : "them"}.`,
          });
        }
      });
    }

    function onOnline() {
      syncClock();
      syncQueue();
    }
    function onVisible() {
      // A phone that slept can have drifted; re-measure when the app comes back.
      if (document.visibilityState === "visible") syncClock();
    }

    syncClock();
    syncQueue();
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const queueInterval = setInterval(syncQueue, 30_000);
    const clockInterval = setInterval(syncClock, CLOCK_RESYNC_MS);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(queueInterval);
      clearInterval(clockInterval);
    };
  }, [employeeId, router]);

  // Tick once a second. `now` starts null so the server render and first client render match.
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(tick);
    };
  }, []);

  function handleClock() {
    setMessage(null);
    if (!navigator.geolocation) {
      setMessage({ tone: "error", text: "Your browser doesn't support location services." });
      return;
    }

    // Stamp the tap NOW (before the GPS fix, which can take seconds), corrected
    // by the last measured server offset. The server ignores this for a live tap
    // and uses its own clock; it matters only if the tap has to be queued offline.
    const tappedAt = stampTap(offsetRef.current);
    const eventType = localNext;

    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const attempt = {
          id: crypto.randomUUID(),
          employeeId,
          eventType,
          clientCapturedAt: tappedAt,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy ?? null,
        };

        try {
          const response = await fetch("/api/attendance/clock", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              eventType: attempt.eventType,
              clientCapturedAt: attempt.clientCapturedAt,
              latitude: attempt.latitude,
              longitude: attempt.longitude,
              accuracyMeters: attempt.accuracyMeters,
              attemptId: attempt.id,
              queued: false,
            }),
          });
          const result: ClockResult = await response.json();
          handleResult(result, eventType);
        } catch {
          // FR-ATT-08: offline (or the server couldn't be reached) — queue it with
          // the original tap time/location and let the background flush sync it.
          // The same attempt id means that if the server DID get this request and
          // only the reply was lost, the retry is recognised instead of doubled.
          enqueueClockAttempt(attempt);
          setQueuedCount(readQueue(employeeId).length);
          setLocalNext(oppositeOf(eventType));
          setMessage({
            tone: "info",
            text: "You're offline — this was saved and will sync automatically once you're back online.",
          });
        } finally {
          setLoading(false);
        }
      },
      (geoError) => {
        setLoading(false);
        // FR-ATT-03: GPS disabled/permission denied — clear, actionable message.
        setMessage({
          tone: "error",
          text:
            geoError.code === geoError.PERMISSION_DENIED
              ? "Location permission is off. Enable it in your browser/device settings to clock in."
              : "Couldn't get your location. Make sure GPS is enabled and try again.",
        });
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  function handleResult(result: ClockResult, eventType: "clock_in" | "clock_out") {
    if (!result.success) {
      if (result.reason === "outside_geofence") {
        const distance = Math.round(result.distance_meters ?? 0);
        setMessage({
          tone: "error",
          text: `You're ${distance}m away from ${locationName ?? "your work location"} — you need to be within ${result.radius_meters}m to clock in.`,
        });
      } else {
        setMessage({
          tone: "error",
          text: REASON_MESSAGE[result.reason] ?? "Couldn't record that — please try again.",
        });
      }
      return;
    }

    // Recorded (or already had been): the opposite action is next, and the
    // page's server data (Today list, status, month summary) is now stale.
    setLocalNext(oppositeOf(eventType));
    router.refresh();

    // The time the SERVER recorded — the one that counts — not the phone's.
    const at = result.recorded_at ? formatClockTime(result.recorded_at) : null;
    const atText = at ? ` at ${at}` : "";

    if (result.duplicate) {
      setMessage({
        tone: "info",
        text: `Already recorded${atText}.`,
      });
      return;
    }

    // Phase 31: an evening clock-in on a night-shift date is the shift's evidence,
    // not the day shift: it is never late and the admin decides the shift afterwards.
    if (result.night_shift) {
      setMessage({
        tone: "success",
        text:
          eventType === "clock_out"
            ? `Clocked out${atText}.`
            : `Clocked in${atText} for your night shift — no lateness applies.`,
      });
      return;
    }

    // Phase 28B: a non-deductible day (public holiday today) is never late —
    // no late status, no deduction, no warning. The reason comes from the
    // database (record_clock_event), not from a second copy of the rule here.
    if (result.non_deductible_reason) {
      setMessage({
        tone: "success",
        text:
          eventType === "clock_out"
            ? `Clocked out${atText}.`
            : `Clocked in${atText} — ${nonDeductibleLabel(result.non_deductible_reason)?.toLowerCase()}, so no lateness applies.`,
      });
      return;
    }

    if (result.status === "late") {
      // Same rule as the backend: calculateLatenessDeduction() in deductions.ts.
      const raw = result.late_minutes_since_start ?? result.minutes_late ?? 0;
      const live = buildLateClockInMessage({ rawMinutes: raw, rule: latenessRule, dailyWage });
      setMessage({
        tone: "info",
        text: live
          ? `Clocked in${atText}. ${live.text}`
          : `Clocked in${atText} — you're ${pluralMinutes(raw)} late.`,
      });
    } else if (result.status === "on_time") {
      setMessage({ tone: "success", text: `Clocked in${atText} — on time.` });
    } else {
      setMessage({ tone: "success", text: `Clocked out${atText}.` });
    }
  }

  const skewWarning = offsetMs !== null ? describeClockSkew(offsetMs) : null;

  return (
    <Card className="flex flex-col items-center gap-4 py-8">
      <div className="flex items-center gap-1.5 text-sm text-muted">
        <MapPin size={14} />
        {locationName ?? "No work location assigned"}
      </div>

      <div className="flex flex-col items-center" aria-live="off">
        <p className="text-3xl font-semibold tabular-nums">
          {now === null ? "--:--:--" : formatClockTime(now + (offsetMs ?? 0), true)}
        </p>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
          <Clock size={11} />
          {offsetMs !== null
            ? "Server time — this is the time that will be recorded"
            : "Phone time — couldn't reach the server to check it"}
        </p>
      </div>

      {skewWarning && (
        <p className="w-full rounded-lg bg-status-amber-bg px-3 py-2 text-center text-xs text-status-amber">
          {skewWarning}
        </p>
      )}

      {message && (
        <p
          key={message.text}
          className={
            "w-full animate-fade-in-up rounded-lg px-3 py-2 text-center text-sm " +
            (message.tone === "success"
              ? "bg-status-green-bg text-status-green"
              : message.tone === "error"
                ? "bg-status-red-bg text-status-red"
                : "bg-status-amber-bg text-status-amber")
          }
        >
          {message.text}
        </p>
      )}

      {queuedCount > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <WifiOff size={12} />
          {queuedCount} clock event{queuedCount === 1 ? "" : "s"} waiting to sync
        </p>
      )}

      <Button
        size="lg"
        className="w-full"
        onClick={handleClock}
        loading={loading}
        disabled={!locationName}
      >
        {loading
          ? "Getting your location…"
          : localNext === "clock_in"
            ? "Clock In"
            : "Clock Out"}
      </Button>
    </Card>
  );
}
