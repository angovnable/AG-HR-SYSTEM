"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { raiseDisciplinaryCase } from "@/lib/disciplinary/actions";
import { CASE_TYPE_LABEL, CASE_TYPE_ORDER, type CaseType, type CaseStatus } from "@/lib/disciplinary/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";

type CaseRow = {
  id: string;
  profile_id: string;
  employee_name: string;
  case_type: CaseType;
  status: CaseStatus;
  description: string;
  created_at: string;
  resolved_at: string | null;
};

type Employee = {
  id: string;
  full_name: string;
};

// StatusBadge only accepts a subset of statuses it knows about.
// 'open' and 'resolved' are both in its Status union (added this phase).
function caseStatusForBadge(status: CaseStatus): "open" | "resolved" {
  return status;
}

export function DisciplinaryCasesManager({
  cases,
  employees,
}: {
  cases: CaseRow[];
  employees: Employee[];
}) {
  const router = useRouter();

  const [showForm, setShowForm] = useState(false);
  const [profileId, setProfileId] = useState("");
  const [caseType, setCaseType] = useState<CaseType>("warning");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Filter state.
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "resolved">("all");

  const filtered = cases.filter(
    (c) => statusFilter === "all" || c.status === statusFilter,
  );

  const openCount = cases.filter((c) => c.status === "open").length;

  async function handleRaise(e: React.FormEvent) {
    e.preventDefault();
    if (!profileId) {
      setError("Select an employee.");
      return;
    }
    setError(null);
    setLoading(true);

    const result = await raiseDisciplinaryCase({ profileId, caseType, description });
    setLoading(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setShowForm(false);
    setProfileId("");
    setCaseType("warning");
    setDescription("");
    // Navigate directly to the new case's detail page.
    router.push(`/admin/disciplinary/${result.data.caseId}`);
  }

  return (
    <div className="space-y-6">
      {/* Summary strip */}
      {openCount > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-status-amber-bg bg-status-amber-bg/30 px-4 py-3 text-sm text-status-amber">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {openCount} open {openCount === 1 ? "case" : "cases"} require attention.
          </span>
        </div>
      )}

      {/* Raise case form */}
      {showForm ? (
        <Card className="space-y-4">
          <p className="text-sm font-medium">Raise a disciplinary case</p>
          <form onSubmit={handleRaise} className="space-y-4">
            {error && <p className="text-xs text-status-red">{error}</p>}

            <div>
              <Label htmlFor="discEmployee">Employee</Label>
              <select
                id="discEmployee"
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                required
              >
                <option value="">Select employee…</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="discCaseType">Case type</Label>
              <select
                id="discCaseType"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value as CaseType)}
                className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {CASE_TYPE_ORDER.map((t) => (
                  <option key={t} value={t}>
                    {CASE_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="discDescription">Description</Label>
              <textarea
                id="discDescription"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                placeholder="Describe the disciplinary matter, dates, witnesses, and any relevant context…"
                className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                required
              />
            </div>

            <div className="flex gap-2">
              <Button type="submit" loading={loading}>
                Raise case
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowForm(false);
                  setError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Button onClick={() => setShowForm(true)}>Raise new case</Button>
      )}

      {/* Filter tabs */}
      <div className="flex gap-2 border-b border-border">
        {(["all", "open", "resolved"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setStatusFilter(f)}
            className={`pb-2 text-sm font-medium capitalize transition-colors ${
              statusFilter === f
                ? "border-b-2 border-primary text-foreground"
                : "text-muted hover:text-foreground"
            }`}
          >
            {f === "all" ? `All (${cases.length})` : `${f.charAt(0).toUpperCase() + f.slice(1)} (${cases.filter((c) => c.status === f).length})`}
          </button>
        ))}
      </div>

      {/* Cases list */}
      {filtered.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">
          {statusFilter === "all" ? "No cases on record." : `No ${statusFilter} cases.`}
        </p>
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => (
            <Link
              key={c.id}
              href={`/admin/disciplinary/${c.id}`}
              className="block rounded-xl border border-border bg-surface p-4 shadow-sm transition-colors hover:border-primary/40 hover:bg-background"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{c.employee_name}</p>
                    <span className="text-muted">·</span>
                    <span className="text-sm text-muted">{CASE_TYPE_LABEL[c.case_type]}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted line-clamp-2">{c.description}</p>
                  <p className="mt-2 text-xs text-muted">
                    Raised {new Date(c.created_at).toLocaleDateString("en-GB", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                    {c.resolved_at && (
                      <>
                        {" "}· Resolved{" "}
                        {new Date(c.resolved_at).toLocaleDateString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </>
                    )}
                  </p>
                </div>
                <StatusBadge status={caseStatusForBadge(c.status)} className="shrink-0" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
