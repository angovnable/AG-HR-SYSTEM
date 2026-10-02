# Phase 20 — Bonuses & Additions Ledger (FR-BON-01 … 07)

## What changed
| FR | Delivered |
|---|---|
| BON-01 | `bonuses` table (employee, Nairobi `pay_period`, amount > 0, category performance/holiday/overtime/commission/other, **required** reason, awarded_by, reversal columns). No delete policy: a wrong bonus is reversed, never removed. |
| BON-02 | **Award bonus** on the Payroll page (single or several) and on each employee's payroll page (fixed employee). Awards always land in the *current* Nairobi month, so the form only appears when viewing the current month. |
| BON-03 | Multi-award uses the Phase 18 recipient picker (individuals, department, location), same amount for all or an amount per person, and a confirmation step with head-count and total cost. |
| BON-04 | Bonus ledger under the payroll table (and per employee) with a **Reverse** button that needs a reason; the original row stays visible, flagged. |
| BON-05 | Payroll page, CSV export, `/me/payslip` and the payslip PDF gain **Bonuses**; **Net = base + bonuses − deductions** (one helper, `netPay()` in `src/lib/payroll/bonuses.ts`). |
| BON-06 | A bonus can't be added to, or reversed in, a closed period (DB trigger, same wording as the deduction guard). |
| BON-07 | `award_bonuses()` / `reverse_bonus()` write the audit rows (`bonus_awarded`, `bonus_reversed`) in the same transaction; audit page labels added. |

## Design notes
- **RPC-only writes.** Unlike `deductions`, clients have no insert/update policy on `bonuses`. All writes go through `award_bonuses(jsonb, category, reason)` and `reverse_bonus(id, reason)` (SECURITY DEFINER, admin-only, own organization, active `employee` targets only, ≤ 200 per call, all-or-nothing). A trigger also freezes every column except the reversal ones.
- **Snapshots carry bonuses.** `pay_period_entries` gains `total_bonuses`, `bonus_count`, `bonus_lines`; `close_pay_period()` is replaced so net = base + bonuses − deductions and closed payslips/exports/screens stay immutable. Periods closed before this migration read as 0 bonuses, with net unchanged.
- Employees read only their own bonuses (RLS); other organizations see nothing.
- Statutory deductions (PAYE, NSSF, SHIF/NHIF, housing levy) are out of scope, as agreed.

## Known limitation (resolved in Phase 23)
A payslip PDF generated for an *open* month isn't regenerated when a bonus is later awarded or reversed (closed months are re-rendered from the snapshot). Admins can use "Generate payslips" again after changes; Phase 23 stops caching provisional payslips altogether. Notifications for bonuses are Phase 21.

## Deploy
1. Run `supabase/migrations/0022_bonuses.sql` (after 0021).
2. `npm run db:types`.
3. Tests: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase20_bonuses.test.sql` (41 checks, rolled back); `npx vitest run`.

## Files
New: `0022_bonuses.sql`, `phase20_bonuses.test.sql`, `src/lib/payroll/bonuses.ts(+test)`, `bonus-actions.ts`, `src/components/admin/award-bonus-form.tsx`, `reverse-bonus-button.tsx`.
Changed: admin payroll page and employee payroll page, `/me/payslip`, `api/payroll/export/route.ts`, `payslip.tsx`, `payslip-template.tsx`, audit page, `database.types.ts`.
