"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Pencil, Plus, Trash2 } from "lucide-react";
import { createClosure, deleteClosure, updateClosure, type ClosureSaveFacts } from "@/lib/closures/actions";
import { chargedSummary, describeExclusions, previewClosure, type ClosureHoliday } from "@/lib/closures/preview";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export type ClosureRow = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  exemptIds: string[];
};

type Employee = { id: string; name: string };

const FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function formatDate(date: string): string {
  return FORMAT.format(new Date(`${date}T00:00:00Z`));
}

/**
 * Phase 29 — list, create, edit and delete company closures.
 *
 * The preview ("6 working days charged; excluded: 25 Dec, 26 Dec, 1 Jan, and
 * Sunday") is the TypeScript mirror of the database rule; the database is the
 * authority. A closure that has started (or that you move into the past)
 * rewrites everyone's balance, so it asks for a reason, which is audit-logged.
 */
export function ClosuresManager({
  closures,
  employees,
  holidays,
  workingDaysOfWeek,
  today,
}: {
  closures: ClosureRow[];
  employees: Employee[];
  holidays: ClosureHoliday[];
  workingDaysOfWeek: number[];
  today: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"closed" | "new" | { editing: ClosureRow }>("closed");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [exempt, setExempt] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ClosureRow | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const preview = useMemo(
    () => previewClosure({ start: startDate, end: endDate, workingDaysOfWeek, holidays }),
    [startDate, endDate, workingDaysOfWeek, holidays],
  );
  const editing = typeof mode === "object" ? mode.editing : null;
  const needsReason = (editing ? editing.startDate <= today : false) || (startDate !== "" && startDate <= today);
  const names = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);

  function open(next: "new" | { editing: ClosureRow }) {
    setError(null);
    setNotice(null);
    setReason("");
    setFilter("");
    if (next === "new") {
      setName("");
      setStartDate("");
      setEndDate("");
      setExempt(new Set());
    } else {
      setName(next.editing.name);
      setStartDate(next.editing.startDate);
      setEndDate(next.editing.endDate);
      setExempt(new Set(next.editing.exemptIds));
    }
    setMode(next);
  }

  function describeFacts(facts: ClosureSaveFacts): string {
    const parts = [
      `Saved. ${facts.employeesCharged} employee${facts.employeesCharged === 1 ? " is" : "s are"} charged; ${facts.notified} notified.`,
    ];
    if (facts.shortfallEmployees > 0) {
      parts.push(
        `${facts.shortfallEmployees} employee${facts.shortfallEmployees === 1 ? "" : "s"} now ${facts.shortfallEmployees === 1 ? "has" : "have"} a negative annual balance. ` +
          `Add an adjustment with a reason on the Leave balances report; until then they can't request annual leave.`,
      );
    }
    if (facts.existingDeductions > 0) {
      parts.push(
        `${facts.existingDeductions} automatic late/absent deduction${facts.existingDeductions === 1 ? "" : "s"} already exist${facts.existingDeductions === 1 ? "s" : ""} on closure days. ` +
          `They are not reversed automatically: reverse them on the Payroll page.`,
      );
    }
    return parts.join(" ");
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const input = {
      name,
      startDate,
      endDate,
      exemptEmployeeIds: [...exempt],
      reason,
    };
    const result = editing ? await updateClosure(editing.id, input) : await createClosure(input);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(describeFacts(result.facts));
    setMode("closed");
    router.refresh();
  }

  async function handleDelete() {
    if (!deleting) return;
    setError(null);
    setBusy(true);
    const result = await deleteClosure(deleting.id, deleteReason);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(`Closure deleted. ${result.notified} employee${result.notified === 1 ? "" : "s"} notified; their leave days were returned.`);
    setDeleting(null);
    setDeleteReason("");
    router.refresh();
  }

  function toggle(id: string) {
    setExempt((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const visibleEmployees = employees.filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const deletingStarted = deleting ? deleting.startDate <= today : false;

  return (
    <div className="space-y-4">
      {notice && (
        <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green" role="status">
          {notice}
        </p>
      )}
      {error && mode === "closed" && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red" role="alert">
          {error}
        </p>
      )}

      {mode === "closed" && (
        <div>
          <Button type="button" onClick={() => open("new")}>
            <Plus size={16} className="mr-1.5" />
            Add closure
          </Button>
        </div>
      )}

      {mode !== "closed" && (
        <Card>
          <form onSubmit={handleSave} className="space-y-4">
            <p className="text-sm font-medium">{editing ? `Edit closure: ${editing.name}` : "New closure"}</p>
            {error && (
              <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red" role="alert">
                {error}
              </p>
            )}
            <div>
              <Label htmlFor="closureName">Name</Label>
              <Input
                id="closureName"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Year-end shutdown"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="closureStart">First day closed</Label>
                <Input id="closureStart" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              </div>
              <div>
                <Label htmlFor="closureEnd">Last day closed</Label>
                <Input id="closureEnd" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
              </div>
            </div>

            {preview.error && (
              <p className="text-sm text-status-red" role="alert">
                {preview.error}
              </p>
            )}
            {preview.valid && (
              <div className="space-y-2 rounded-lg border border-border bg-background px-3 py-2 text-sm" aria-live="polite">
                <p className="font-medium">{chargedSummary(preview)} to each employee&apos;s annual leave</p>
                {describeExclusions(preview) && (
                  <p className="text-xs text-muted">Excluded: {describeExclusions(preview)}.</p>
                )}
                {preview.byYear.length > 1 && (
                  <p className="text-xs text-muted">
                    Split by year: {preview.byYear.map((y) => `${y.days} in ${y.year}`).join(", ")}.
                  </p>
                )}
                <p className="text-xs text-muted">
                  Employees who joined during the closure are charged only from their start date. Staff you exempt below
                  are not charged.
                </p>
                {preview.warnings.map((w) => (
                  <p key={w} className="flex gap-1.5 rounded-md bg-status-amber-bg px-2 py-1.5 text-xs text-status-amber">
                    <AlertTriangle size={14} className="mt-px shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <div>
                <p className="text-sm font-medium">Staff who must work during the closure</p>
                <p className="text-xs text-muted">
                  Exempt staff (security, a skeleton crew) are not charged annual leave, and normal attendance rules apply
                  to them on these days.
                </p>
              </div>
              <Input
                aria-label="Filter employees"
                placeholder="Filter by name"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                {visibleEmployees.map((p) => (
                  <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input type="checkbox" checked={exempt.has(p.id)} onChange={() => toggle(p.id)} />
                    {p.name}
                  </label>
                ))}
                {visibleEmployees.length === 0 && <p className="text-xs text-muted">No matching employees.</p>}
              </div>
              {exempt.size > 0 && <p className="text-xs text-muted">{exempt.size} exempt</p>}
            </div>

            {needsReason && (
              <div>
                <Label htmlFor="closureReason">Reason for this change</Label>
                <textarea
                  id="closureReason"
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-primary"
                  placeholder="This closure has started or covers days that have passed, so changing it rewrites leave balances."
                />
                <p className="mt-1 text-xs text-muted">Recorded in the audit trail.</p>
              </div>
            )}

            <div className="flex gap-2">
              <Button type="submit" loading={busy} disabled={!preview.valid}>
                {editing ? "Save changes" : "Create closure"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setMode("closed")} disabled={busy}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="space-y-2">
        {closures.map((c) => {
          const p = previewClosure({ start: c.startDate, end: c.endDate, workingDaysOfWeek, holidays });
          const state = c.endDate < today ? "Past" : c.startDate <= today ? "In progress" : "Upcoming";
          return (
            <Card key={c.id} className="space-y-1">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">
                    {c.name} <span className="ml-1 text-xs font-normal text-muted">{state}</span>
                  </p>
                  <p className="text-xs text-muted">
                    {formatDate(c.startDate)} to {formatDate(c.endDate)} · {chargedSummary(p).toLowerCase()}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => open({ editing: c })}>
                    <Pencil size={14} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Delete ${c.name}`}
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setDeleting(c);
                    }}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
              {c.exemptIds.length > 0 && (
                <p className="text-xs text-muted">
                  Working through it: {c.exemptIds.map((id) => names.get(id) ?? "Former employee").join(", ")}
                </p>
              )}
              {describeExclusions(p) && <p className="text-xs text-muted">Not charged: {describeExclusions(p)}.</p>}
            </Card>
          );
        })}
        {closures.length === 0 && mode === "closed" && (
          <Card className="text-center text-sm text-muted">No closures declared yet.</Card>
        )}
      </div>

      {deleting && (
        <Card className="space-y-3 border-status-red">
          <p className="text-sm font-medium">Delete &ldquo;{deleting.name}&rdquo;?</p>
          <p className="text-xs text-muted">
            The days charged to employees&apos; annual leave are returned and each affected employee is notified.
          </p>
          {error && (
            <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red" role="alert">
              {error}
            </p>
          )}
          {deletingStarted && (
            <div>
              <Label htmlFor="deleteReason">Reason (required: this closure has started)</Label>
              <Input id="deleteReason" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
            </div>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="danger" loading={busy} onClick={handleDelete} disabled={deletingStarted && !deleteReason.trim()}>
              Delete closure
            </Button>
            <Button type="button" variant="secondary" onClick={() => { setDeleting(null); setError(null); }} disabled={busy}>
              Keep it
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
