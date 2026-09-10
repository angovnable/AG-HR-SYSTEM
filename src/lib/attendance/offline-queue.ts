"use client";

const STORAGE_KEY = "ag-hr-clock-queue";

export type QueuedClockAttempt = {
  id: string;
  eventType: "clock_in" | "clock_out";
  clientCapturedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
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
  const queue = readQueue();
  queue.push(attempt);
  writeQueue(queue);
}

export function readQueue(): QueuedClockAttempt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as QueuedClockAttempt[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedClockAttempt[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
}

function removeFromQueue(id: string) {
  writeQueue(readQueue().filter((item) => item.id !== id));
}

/**
 * Attempts to submit every queued attempt. An attempt is removed from the
 * queue once the server has *definitively* responded (success or a real
 * rejection like outside_geofence) — only a network-level failure leaves
 * it queued for the next flush.
 */
export async function flushClockQueue(): Promise<void> {
  const queue = readQueue();
  for (const attempt of queue) {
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
        }),
      });
      if (response.ok || response.status === 400 || response.status === 401) {
        // Got a real answer from the server (even a rejection) — done
        // with this attempt either way, it can't be usefully retried.
        removeFromQueue(attempt.id);
      }
      // A 500 or a thrown network error: leave it queued, try again next flush.
    } catch {
      // Still offline — leave queued.
    }
  }
}
