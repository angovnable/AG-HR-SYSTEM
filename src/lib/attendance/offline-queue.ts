"use client";

const STORAGE_KEY = "ag-hr-clock-queue";

/** Mirrors the 24h bound in record_clock_event_v2() (0032): older taps can no longer be recorded at their own time. */
export const MAX_QUEUED_AGE_MS = 24 * 60 * 60 * 1000;

export type QueuedClockAttempt = {
  /** Doubles as the idempotency key (attemptId) so a retry can never record the tap twice. */
  id: string;
  /** Whose tap this is. A shared phone must never submit one person's tap under another's login. */
  employeeId?: string;
  eventType: "clock_in" | "clock_out";
  /**
   * When the button was tapped, as best the phone knew: its clock corrected by
   * the last measured server offset. The server only honours it, within strict
   * bounds, for a queued tap; for a live tap it uses its own clock.
   */
  clientCapturedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
};

export type FlushResult = {
  /** Taps the server definitively accepted (recorded, or already recorded). */
  synced: number;
  /** Taps too old to record at their own time; removed and reported to the user. */
  expired: number;
};

/**
 * FR-ATT-08 — offline-tolerant clock-in/out.
 *
 * Deliberately NOT built on the Background Sync API: it isn't supported
 * in iOS Safari at all (and the SRS/Development Guide both flag
 * cross-device GPS/Safari testing as a real concern for this project), so
 * a "true" background sync would silently fail to actually retry on a
 * large share of target devices. This is a plain localStorage queue that
 * gets flushed whenever the app is open and online — on load, when the
 * browser fires an 'online' event, and (belt and suspenders) every 30s
 * while the Employee tab is foregrounded. That covers the FR-ATT-08 case
 * ("submitted while the device is briefly offline") correctly; it does
 * not cover "closed the app while offline and never reopened it," which
 * would need a native app or a real push-triggered background sync —
 * out of scope here.
 */
export function enqueueClockAttempt(attempt: QueuedClockAttempt) {
  const queue = readAllQueued();
  queue.push(attempt);
  writeQueue(queue);
}

function readAllQueued(): QueuedClockAttempt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as QueuedClockAttempt[]) : [];
  } catch {
    return [];
  }
}

/** The queued taps belonging to `employeeId` (or, for entries saved before 0032, to anyone). */
export function readQueue(employeeId?: string): QueuedClockAttempt[] {
  return readAllQueued().filter(
    (item) => !employeeId || !item.employeeId || item.employeeId === employeeId,
  );
}

function writeQueue(queue: QueuedClockAttempt[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // Storage full or blocked: nothing more we can do; the tap was already shown as queued.
  }
}

function removeFromQueue(id: string) {
  writeQueue(readAllQueued().filter((item) => item.id !== id));
}

let flushing: Promise<FlushResult> | null = null;

/**
 * Attempts to submit every queued attempt for this employee, oldest first.
 * An attempt is removed from the queue once the server has *definitively*
 * responded (success or a real rejection like outside_geofence) — only a
 * network-level failure or a 5xx leaves it queued for the next flush.
 *
 * Concurrent calls share one run, and each tap carries its idempotency key,
 * so overlapping flushes (or a tap that actually reached the server before
 * the response was lost) can never record an event twice.
 */
export function flushClockQueue(employeeId?: string): Promise<FlushResult> {
  if (flushing) return flushing;
  flushing = runFlush(employeeId).finally(() => {
    flushing = null;
  });
  return flushing;
}

async function runFlush(employeeId?: string): Promise<FlushResult> {
  const result: FlushResult = { synced: 0, expired: 0 };
  const queue = readQueue(employeeId).sort(
    (a, b) => Date.parse(a.clientCapturedAt) - Date.parse(b.clientCapturedAt),
  );

  for (const attempt of queue) {
    // Too old to be recorded at its own time: the server would stamp it with
    // *now*, which would be a wrong time. Drop it and tell the person instead.
    if (Date.now() - Date.parse(attempt.clientCapturedAt) > MAX_QUEUED_AGE_MS) {
      removeFromQueue(attempt.id);
      result.expired += 1;
      continue;
    }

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
          queued: true,
        }),
      });
      if (response.status === 401) {
        // Signed out. Keep the tap: it is still this person's, and goes through
        // once they sign back in. Nothing after it can succeed either.
        break;
      }
      if (response.ok || response.status === 400) {
        // Got a real answer from the server (even a rejection such as
        // outside_geofence, which comes back as a 200 with success:false) —
        // done with this attempt either way, it can't be usefully retried.
        removeFromQueue(attempt.id);
        if (response.ok) {
          const body = (await response.json().catch(() => null)) as { success?: boolean } | null;
          if (body?.success) result.synced += 1;
        }
      }
      // A 500 or a thrown network error: leave it queued, try again next flush.
    } catch {
      // Still offline — leave queued. Later taps depend on this one's order, so stop here.
      break;
    }
  }
  return result;
}
