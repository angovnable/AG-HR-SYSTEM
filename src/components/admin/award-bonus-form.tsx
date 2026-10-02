"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { RecipientPicker } from "@/components/recipients/recipient-picker";
import { awardBonuses } from "@/lib/payroll/bonus-actions";
import {
  BONUS_CATEGORIES,
  BONUS_CATEGORY_LABEL,
  buildAwards,
  totalCost,
  type BonusCategory,
} from "@/lib/payroll/bonuses";
import type { Recipient } from "@/lib/recipients/selection";

const kes = (n: number) => `KES ${n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Phase 20 (FR-BON-02/03) — award a bonus to one employee (when `fixedEmployee`
 * is given, e.g. from their payroll page) or to several using the Phase 18
 * recipient picker, with the same amount for everyone or one amount each.
 * A confirmation step states the head-count and total cost before anything is
 * written. The award always lands in the current open pay month.
 */
export function AwardBonusForm({
  fixedEmployee,
  recipients = [],
  departments = [],
  workLocations = [],
}: {
  fixedEmployee?: { id: string; full_name: string };
  recipients?: Recipient[];
  departments?: { id: string; name: string }[];
  workLocations?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(fixedEmployee ? [fixedEmployee.id] : []);
  const [mode, setMode] = useState<"same" | "each">("same");
  const [sameAmount, setSameAmount] = useState("");
  const [perPerson, setPerPerson] = useState<Record<string, string>>({});
  const [category, setCategory] = useState<BonusCategory>("performance");
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"compose" | "confirm">("compose");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const nameOf = new Map<string, string>(recipients.map((r) => [r.id, r.full_name]));
  if (fixedEmployee) nameOf.set(fixedEmployee.id, fixedEmployee.full_name);

  const built = buildAwards(selected, mode, sameAmount, perPerson);

  function handleReview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!built.ok) return setError(built.error);
    if (!reason.trim()) return setError("A reason is required — it appears on the payslip.");
    setStep("confirm");
  }

  async function handleConfirm() {
    if (!built.ok) return;
    setLoading(true);
    setError(null);
    const result = await awardBonuses({ awards: built.awards, category, reason });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      setStep("compose");
      return;
    }
    setDone(`Awarded ${kes(result.data.total)} to ${result.data.count} employee${result.data.count === 1 ? "" : "s"} for ${result.data.payPeriod}.`);
    setOpen(false);
    setStep("compose");
    setSameAmount("");
    setPerPerson({});
    setReason("");
    if (!fixedEmployee) setSelected([]);
    router.refresh();
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-1">
        <Button type="button" variant="secondary" onClick={() => { setOpen(true); setDone(null); }}>
          <Gift size={14} />
          {fixedEmployee ? "Award bonus" : "Award bonus…"}
        </Button>
        {done && <p className="text-xs text-status-green">{done}</p>}
      </div>
    );
  }

  return (
    <Card className="w-full space-y-4">
      <p className="text-sm font-medium">
        {fixedEmployee ? `Award bonus — ${fixedEmployee.full_name}` : "Award bonus"}
      </p>
      {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}

      {step === "compose" ? (
        <form onSubmit={handleReview} className="space-y-4">
          {!fixedEmployee && (
            <div>
              <p className="mb-1.5 text-sm font-medium">Employees</p>
              <RecipientPicker
                recipients={recipients}
                departments={departments}
                workLocations={workLocations}
                value={selected}
                onChange={setSelected}
              />
            </div>
          )}

          {selected.length > 1 && (
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "same"} onChange={() => setMode("same")} />
                Same amount for everyone
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "each"} onChange={() => setMode("each")} />
                Amount per person
              </label>
            </div>
          )}

          {mode === "same" || selected.length <= 1 ? (
            <div className="max-w-xs">
              <Label htmlFor="bonusAmount">Amount (KES)</Label>
              <Input id="bonusAmount" inputMode="decimal" value={sameAmount} onChange={(e) => setSameAmount(e.target.value)} placeholder="e.g. 2,500" />
            </div>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-border p-2">
              {selected.map((id) => (
                <div key={id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm">{nameOf.get(id) ?? id}</span>
                  <Input
                    aria-label={`Amount for ${nameOf.get(id) ?? id}`}
                    inputMode="decimal"
                    className="h-9 w-32"
                    value={perPerson[id] ?? ""}
                    onChange={(e) => setPerPerson((p) => ({ ...p, [id]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="bonusCategory">Category</Label>
              <select
                id="bonusCategory"
                value={category}
                onChange={(e) => setCategory(e.target.value as BonusCategory)}
                className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
              >
                {BONUS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{BONUS_CATEGORY_LABEL[c]}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="bonusReason">Reason (shown on the payslip)</Label>
              <Input id="bonusReason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Q3 sales target met" />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Review</Button>
          </div>
        </form>
      ) : (
        built.ok && (
          <div className="space-y-4">
            <div className="rounded-lg bg-background p-3 text-sm">
              <p>
                <strong>{built.awards.length}</strong> employee{built.awards.length === 1 ? "" : "s"} · total cost{" "}
                <strong>{kes(totalCost(built.awards))}</strong>
              </p>
              <p className="mt-1 text-muted">
                {BONUS_CATEGORY_LABEL[category]} — “{reason.trim()}”. Added to the current open pay month; it can be reversed later with a reason.
              </p>
              <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto">
                {built.awards.map((a) => (
                  <li key={a.employeeId} className="flex justify-between gap-3">
                    <span className="truncate">{nameOf.get(a.employeeId) ?? a.employeeId}</span>
                    <span>{kes(a.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setStep("compose")}>Back</Button>
              <Button type="button" loading={loading} onClick={handleConfirm}>Confirm award</Button>
            </div>
          </div>
        )
      )}
    </Card>
  );
}
