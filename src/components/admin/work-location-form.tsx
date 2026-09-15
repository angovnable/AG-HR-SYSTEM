"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LocateFixed } from "lucide-react";
import { createWorkLocation } from "@/lib/attendance/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { InfoTooltip } from "@/components/ui/info-tooltip";

export function WorkLocationForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [radiusMeters, setRadiusMeters] = useState("100");
  const [startTime, setStartTime] = useState("08:00");
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState("10");
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function useCurrentLocation() {
    setError(null);
    if (!navigator.geolocation) {
      setError("Your browser doesn't support location services.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLatitude(position.coords.latitude.toFixed(6));
        setLongitude(position.coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setError("Couldn't get your current location. Enter coordinates manually instead.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createWorkLocation({
      name,
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      radiusMeters: parseInt(radiusMeters, 10),
      startTime,
      gracePeriodMinutes: parseInt(gracePeriodMinutes, 10),
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.push("/admin/locations");
    router.refresh();
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="name">Location name</Label>
          <Input
            id="name"
            required
            placeholder="e.g. Head Office"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <Label className="mb-0">Coordinates</Label>
            <button
              type="button"
              onClick={useCurrentLocation}
              disabled={locating}
              className="flex items-center gap-1 text-xs font-medium text-primary"
            >
              <LocateFixed size={14} />
              {locating ? "Locating…" : "Use my current location"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input
              type="number"
              step="any"
              required
              placeholder="Latitude"
              value={latitude}
              onChange={(e) => setLatitude(e.target.value)}
            />
            <Input
              type="number"
              step="any"
              required
              placeholder="Longitude"
              value={longitude}
              onChange={(e) => setLongitude(e.target.value)}
            />
          </div>
          <p className="mt-1 text-xs text-muted">
            Stand at the site and tap &quot;Use my current location,&quot; or
            enter coordinates manually.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="radius">Radius (m)</Label>
              <InfoTooltip text="How far an employee can be from these coordinates and still clock in. Smaller is stricter; 100m suits a single building, larger sites may need more." />
            </div>
            <Input
              id="radius"
              type="number"
              min={10}
              required
              value={radiusMeters}
              onChange={(e) => setRadiusMeters(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="startTime">Start time</Label>
            <Input
              id="startTime"
              type="time"
              required
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="grace">Grace (min)</Label>
              <InfoTooltip text="Minutes after Start time an employee can still clock in without being marked late. A clock-in past this window is recorded as late and may trigger a deduction." />
            </div>
            <Input
              id="grace"
              type="number"
              min={0}
              required
              value={gracePeriodMinutes}
              onChange={(e) => setGracePeriodMinutes(e.target.value)}
            />
          </div>
        </div>

        <Button type="submit" className="w-full" loading={loading}>
          Create location
        </Button>
      </form>
    </Card>
  );
}
