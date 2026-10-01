"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  MAX_RECIPIENTS,
  addAll,
  departmentState,
  filterRecipients,
  removeAll,
  toggleDepartment,
  toggleOne,
  type Recipient,
} from "@/lib/recipients/selection";

const SELECT_CLASS =
  "h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary";

/**
 * FR-MSG-06/07 — searchable multi-select of people. Controlled: the parent
 * owns `value` (selected ids). Reusable (Phase 20 awards bonuses with it).
 *
 * - search by name / job title / department; filter by work location (and by
 *   role, only when the list contains more than one role);
 * - "select all shown" / "clear";
 * - department chips select or deselect a whole department (a snapshot of its
 *   members now — not a live link);
 * - chips for removal and a live "N selected" count (with the send limit).
 */
export function RecipientPicker({
  recipients,
  departments,
  workLocations,
  value,
  onChange,
  max = MAX_RECIPIENTS,
}: {
  recipients: Recipient[];
  departments: { id: string; name: string }[];
  workLocations: { id: string; name: string }[];
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
}) {
  const [query, setQuery] = useState("");
  const [locationId, setLocationId] = useState("");
  const [role, setRole] = useState("");

  const departmentNames = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const roles = useMemo(() => Array.from(new Set(recipients.map((r) => r.role))).sort(), [recipients]);
  const byId = useMemo(() => new Map(recipients.map((r) => [r.id, r])), [recipients]);
  const shown = useMemo(
    () => filterRecipients(recipients, { query, locationId, role }, departmentNames),
    [recipients, query, locationId, role, departmentNames],
  );
  const selectedSet = useMemo(() => new Set(value), [value]);
  const departmentsWithPeople = departments.filter((d) => recipients.some((r) => r.department_id === d.id));
  const allShownSelected = shown.length > 0 && shown.every((r) => selectedSet.has(r.id));
  const overLimit = value.length > max;

  return (
    <div className="space-y-3">
      {departmentsWithPeople.length > 0 && (
        <div>
          <p className="mb-1.5 text-sm font-medium">Add a whole department</p>
          <div className="flex flex-wrap gap-2">
            {departmentsWithPeople.map((d) => {
              const state = departmentState(value, recipients, d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={state === "all"}
                  onClick={() => onChange(toggleDepartment(value, recipients, d.id))}
                  className={
                    "rounded-full border px-3 py-1 text-sm transition-colors " +
                    (state === "all"
                      ? "border-primary bg-primary text-white"
                      : state === "some"
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-surface hover:bg-background")
                  }
                >
                  {d.name}
                  {state === "some" ? " (some)" : ""}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, job title or department"
          aria-label="Search people"
          className="h-9 min-w-48 flex-1"
        />
        {workLocations.length > 0 && (
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            aria-label="Filter by work location"
            className={SELECT_CLASS}
          >
            <option value="">All locations</option>
            {workLocations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        {roles.length > 1 && (
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Filter by role" className={SELECT_CLASS}>
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r} value={r}>
                {r.replace("_", " ")}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p role="status" aria-live="polite" className={overLimit ? "font-medium text-status-red" : "text-muted"}>
          {value.length} selected{overLimit ? ` — the limit is ${max} per message` : ` of ${recipients.length}`}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            className="text-primary hover:underline disabled:opacity-50"
            disabled={shown.length === 0}
            onClick={() =>
              onChange(allShownSelected ? removeAll(value, shown.map((r) => r.id)) : addAll(value, shown.map((r) => r.id)))
            }
          >
            {allShownSelected ? "Deselect all shown" : `Select all shown (${shown.length})`}
          </button>
          <button
            type="button"
            className="text-primary hover:underline disabled:opacity-50"
            disabled={value.length === 0}
            onClick={() => onChange([])}
          >
            Clear
          </button>
        </div>
      </div>

      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {shown.map((r) => (
          <li key={r.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-background">
              <input
                type="checkbox"
                checked={selectedSet.has(r.id)}
                onChange={() => onChange(toggleOne(value, r.id))}
                className="h-4 w-4"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.full_name}</span>
                <span className="block truncate text-xs text-muted">
                  {[r.job_title, r.department_id ? departmentNames.get(r.department_id) : null].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No one matches.</li>}
      </ul>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected people">
          {value.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-xs text-primary">
              {byId.get(id)?.full_name ?? "Unknown"}
              <button
                type="button"
                aria-label={`Remove ${byId.get(id)?.full_name ?? "person"}`}
                onClick={() => onChange(removeAll(value, [id]))}
                className="rounded-full p-0.5 hover:bg-primary/20"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
