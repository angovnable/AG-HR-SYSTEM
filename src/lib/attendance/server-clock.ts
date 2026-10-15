"use client";

import { estimateServerOffsetMs, type ClockSyncSample } from "./time";

/**
 * Measures how far this phone's clock is from the database clock: milliseconds
 * to ADD to Date.now() to get server time (positive = phone behind). Takes a few
 * quick samples and keeps the one with the shortest round trip. Returns null when
 * offline or signed out, in which case callers fall back to the raw device clock.
 *
 * This is for display and for stamping offline-queued taps with a better
 * estimate. It is never trusted by the server for a live tap.
 */
export async function measureServerOffsetMs(sampleCount = 3): Promise<number | null> {
  const samples: ClockSyncSample[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const sentAt = Date.now();
    try {
      const response = await fetch("/api/attendance/time", { cache: "no-store" });
      const receivedAt = Date.now();
      if (!response.ok) break;
      const body = (await response.json()) as { serverTime?: number };
      if (typeof body.serverTime !== "number") break;
      samples.push({ sentAt, receivedAt, serverTime: body.serverTime });
    } catch {
      break; // offline
    }
  }
  return estimateServerOffsetMs(samples);
}
