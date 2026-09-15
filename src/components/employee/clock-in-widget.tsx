"use client";

import { useEffect, useState } from "react";
import { MapPin, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  enqueueClockAttempt,
  flushClockQueue,
  readQueue,
} from "@/lib/attendance/offline-queue";

type ClockResult =
  | { success: true; status: "on_time" | "late" | null; minutes_late: number | null }
  | { success: false; reason: string; distance_meters?: number; radius_meters?: number };

const REASON_MESSAGE: Record<string, string> = {
  no_work_location_assigned:
    "You don't have a work location assigned yet. Contact your administrator.",
  work_location_inactive: "Your assigned work location is currently inactive.",
  account_inactive: "Your account is inactive. Contact your administrator.",
  invalid_event_type: "Something went wrong — please try again.",
  server_error: "Something went wrong on our end — please try again.",
};

export function ClockInWidget({
  nextEventType,
  locationName,
}: {
  nextEventType: "clock_in" | "clock_out";
  locationName: string | null;
}) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{
    tone: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);

  useEffect(() => {
    function sync() {
      flushClockQueue().then(() => setQueuedCount(readQueue().length));
    }
    sync();
    window.addEventListener("online", sync);
    const interval = setInterval(sync, 30_000);
    return () => {
      window.removeEventListener("online", sync);
      clearInterval(interval);
    };
  }, []);

  function handleClock() {
    setMessage(null);
    if (!navigator.geolocation) {
      setMessage({ tone: "error", text: "Your browser doesn't support location services." });
      return;
    }

    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const attempt = {
          id: crypto.randomUUID(),
          eventType: nextEventType,
          clientCapturedAt: new Date().toISOString(),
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
            }),
          });
          const result: ClockResult = await response.json();
          handleResult(result);
        } catch {
          // FR-ATT-08: offline — queue it with the original attempt
          // timestamp/location and let the background flush sync it.
          enqueueClockAttempt(attempt);
          setQueuedCount(readQueue().length);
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

  function handleResult(result: ClockResult) {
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

    if (result.status === "late") {
      setMessage({
        tone: "info",
        text: `Clocked in — ${result.minutes_late} minute${result.minutes_late === 1 ? "" : "s"} late.`,
      });
    } else if (result.status === "on_time") {
      setMessage({ tone: "success", text: "Clocked in — on time." });
    } else {
      setMessage({ tone: "success", text: "Clocked out." });
    }
  }

  return (
    <Card className="flex flex-col items-center gap-4 py-8">
      <div className="flex items-center gap-1.5 text-sm text-muted">
        <MapPin size={14} />
        {locationName ?? "No work location assigned"}
      </div>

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
          : nextEventType === "clock_in"
            ? "Clock In"
            : "Clock Out"}
      </Button>
    </Card>
  );
}
