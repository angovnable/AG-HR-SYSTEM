# Phase 27 — Leave Types Simplification & Balance Visibility (FR-LTY-01 … 06)

Client requests 3, 4, 5 and 6: exactly three leave types (Annual, Sick, Emergency) with admin-set days, and employees always see an accurate remaining balance.

## What changed
| FR | Delivered |
|---|---|
| LTY-01 | `leave_types.type_key` (`annual` / `sick` / `emergency`) — a stable key, unique per organisation. Phase 29 finds Annual by this key, never by name. Existing Annual / Sick rows are keyed by name (case and spaces ignored); a missing one is created. |
| LTY-02 | **Emergency** is created for every existing organisation and every new one. Defaults: Annual 21, Sick 14, Emergency 5 (all editable). `seed_default_leave_types()` now seeds the three. |
| LTY-03 | **Settings → Leave days per year** edits only the days of the three types (`setLeaveTypeDays`, audited as `leave_type_days_changed`). No add, no delete, no "no limit" in the UI. |
| LTY-04 | Every other type — Compassionate, any "unpaid"/unlimited type, anything added by hand — is **archived** (`status = 'inactive'`), never deleted. It disappears from the request form, balance cards, report and CSV; history keeps pointing at it. |
| LTY-05 | Unpaid leave is not a type. An absence with no approved request is still the daily-wage deduction (FR-PAY-04). `run_day_close()` is **not touched** in this phase. |
| LTY-06 | Balance visibility, below. |

## Balance visibility (requests 5 and 6)
- **One definition, unchanged:** `remaining = allowance + adjustments − approved − pending` (`leave_balances()`, 0026). Pending days stay reserved at request time and come back on reject / cancel.
- **Employee card:** `18 remaining (3 pending)` per type, always Annual → Sick → Emergency. All three update from the same function, so they cannot disagree.
- **Approval / rejection notice** (`notify_on_leave_reviewed`, redefined): *"Your 3 annual days (01 Mar 2027 to 03 Mar 2027) were approved. You have 18 days left."* Rejection: *"… were rejected. The days have been returned to your balance. You have 18 days left."* A request spanning year-end states each year (*"12 days in 2027 and 11 days in 2028"*). Admin comment still appended. The notice reads `leave_balances()` itself, so it matches the screen. A failure in the notice never blocks the decision.
- **Admin approval screen:** under each pending request, `Annual balance: 21 → 18 days after approving (rejecting keeps it at 21)`. A pending request already holds its days, so *before* = remaining + this request's days and *after* = remaining (`approvalPreview()` in `balance.ts`).

## Design notes
- **The fixed set is a database fact.** `leave_types_guard` (trigger) refuses: a new type, renaming / re-keying / switching off / making unlimited any of the three, reviving an archived type, and days outside 0–366. There is still no delete policy. The UI hides these options, but a direct API call fails too.
- **Archived types take no new requests** — the Phase 25 balance guard now raises *"Compassionate leave is no longer available"* on insert. A request **already pending** on an archived type can still be approved or rejected (it just no longer shows on a balance screen), so nothing gets stuck.
- `leave_balances()` gained a `leave_type_key` column. The return type changed, so 0027 drops and re-creates the function (grants restored); `database.types.ts` is updated by hand and `npm run db:types` will regenerate it equivalently.
- Notification types: **none added** (reuses `leave_reviewed`), so the `notifications_type_check` list from 0025 is left alone.
- `createLeaveType` and `setLeaveTypeUnlimited` server actions were removed (nothing can use them any more). The `is_unlimited` column and the Phase 25 "unlimited" branch of the guard stay for legacy rows.

## Judgement calls to confirm at sign-off
1. **Every non-standard type is archived**, not just Compassionate — the guide says "exactly three", so a custom type an admin added is archived too. The verification script lists them (with request counts) so you can look before deploying.
2. **The three types are reset to "has a limit"** if one had been marked unlimited, since each must have an admin-set number of days.
3. **Names are canonicalised** to Annual / Sick / Emergency (an org that had renamed Annual to e.g. "Vacation" gets the standard name back; its requests stay attached).

## Deploy
1. **Before:** run `supabase/diagnostics/phase27_verify_production.sql` in the live SQL editor. Section 1 must be all `true` (0026 applied) and section 4 must return **zero rows** (balances reconcile with raw requests). Fix drift before going on.
2. Run `supabase/migrations/0027_leave_types_simplification.sql` (after 0026).
3. **After:** rerun the script — sections 1–2 all `true`, the second query in section 3 (organisations without exactly three active types) returns no rows, section 4 still empty.
4. Tests: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase27_leave_types.test.sql` (rolled back; never on production); `npm run typecheck && npm run lint && npm test && npm run build`.

## Files
New: `0027_leave_types_simplification.sql`, `supabase/tests/phase27_leave_types.test.sql`, `supabase/diagnostics/phase27_verify_production.sql`, this doc.
Changed: `src/lib/leave/{actions,allowance-actions,balance,balance.test,balances,report}.ts`, `src/components/admin/{leave-types-manager,leave-bulk-review}.tsx`, `src/app/(admin)/admin/{settings,leave,reports/audit}/page.tsx`, `src/app/(employee)/me/leave/page.tsx`, `src/lib/types/database.types.ts`.
