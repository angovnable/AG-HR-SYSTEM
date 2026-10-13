"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLocationOvertimeStart } from "@/lib/overtime/actions";
import { normalizeClockTime } from "@/lib/overtime/calc";
import { Button } from "@/components/ui/button";

/**
 * FR-OTM-01: the exact time after which work at THIS site counts as overtime.
 * Empty = no overtime at the site. Shown next to start time and grace.
 */
export function LocationOvertimeEditor({ locationId, current }: { locationId: string; current: string | null }) {
  const router = useRouter();
  const saved = normalizeClockTime(current);
  const [value, setValue] = useState(saved ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const dirty = (value || "") !== (saved ?? "");

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await setLocationOvertimeStart(locationId, value === "" ? null : value);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
      <label className="text-xs text-muted" htmlFor={`ot-${locationId}`}>
        Overtime starts at
      </label>
      <input
        id={`ot-${locationId}`}
        type="time"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="h-8 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
      />
      {value !== "" && (
        <button type="button" onClick={() => setValue("")} className="text-xs text-muted underline">
          Clear
        </button>
      )}
      {dirty && (
        <Button size="md" onClick={save} loading={isPending} className="h-8 px-3 text-xs">
          Save
        </Button>
      )}
      <span className="text-xs text-muted">{saved ? "" : "Off — no overtime at this site."}</span>
      {error && <p className="w-full text-xs text-status-red">{error}</p>}
    </div>
  );
}
