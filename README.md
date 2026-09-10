# AG HR System

Digital HR Management & Employee Workforce Management System — AG Tech Hub.
Next.js (TypeScript) · Supabase (Postgres/Auth/Storage/Realtime/Edge
Functions) · Vercel. Multi-tenant from the first migration (see
`supabase/migrations/0001_init.sql`).

## Status: Phase 6 — Reporting & Admin Configuration ✅

Covers FR-REP-01 through FR-REP-04 — `supabase/migrations/0007_reporting.sql`
plus the new `/admin/reports` section and a centralized `/admin/settings`.

- [x] CSV export for attendance and payroll, date-range filterable —
      FR-REP-01. `/api/attendance/export` (new) alongside the existing
      `/api/payroll/export` (FR-PAY-06, unchanged); both take `start`/`end`
      query params and are linked from `/admin/reports`. "Excel format" is
      served as CSV — Excel opens it natively — the same call the Phase 3
      payroll export already made; introducing an `.xlsx`-writing
      dependency for this alone wasn't judged worth it.
- [x] Department and individual attendance trend views — FR-REP-02.
      `/admin/reports` groups the period's `attendance_days` rows by
      `profiles.department`; `/admin/reports/employee/[employeeId]` gives
      the same on-time/late/absent/on-leave breakdown for one employee,
      plus a day-by-day list. The grouping and rate math live in
      `lib/reports/attendance-summary.ts` as pure, unit-tested functions,
      same pattern as `lib/leave/working-days.ts`.
- [x] Centralized Admin settings — FR-REP-03. `/admin/settings` now also
      manages public holidays/rest days (new `public_holidays` table).
      Deduction rates and leave types were already there from Phases 3-4.
      Work start time, grace period, and the geofence list deliberately
      **stay** on `/admin/locations` rather than being duplicated as
      single global values — those are already per-work-location fields,
      and an organization with more than one site needs them to vary by
      site. `/admin/settings` links out to `/admin/locations` for that
      reason; see the page's own note.
- [x] Audit trail viewer — FR-REP-04. `/admin/reports/audit`, filterable
      by date range and action, reading the `audit_log` table that's
      existed since Phase 2. The one real gap this phase closed: salary
      changes (`updateEmployeeSalary()`) were never being logged, despite
      FR-REP-04 naming them explicitly alongside attendance overrides and
      deduction adjustments — fixed in `lib/payroll/actions.ts`
      (`salary_changed`, with before/after amounts in `metadata`).

**New in Phase 6**: `public_holidays` (FR-REP-03) is wired into
`run_day_close()` (redefined again in `0007_reporting.sql`) the same way
`working_days_of_week` already is — a declared holiday is skipped
entirely, so no absent `attendance_days` row or deduction is created for
it. Deliberately **not** wired into `record_clock_event()`'s lateness
classification (Phase 2): the dominant real case is nobody clocks in on a
holiday, and the edge case of an employee who does anyway is a scope call
flagged in that table's comment, not a confirmed SRS decision.

**Known simplifications**:
- Attendance/payroll export is CSV only (see FR-REP-01 above) — no
  `.xlsx` writer dependency was added.
- The audit trail viewer has no pagination beyond a 200-row cap — fine
  at this scale; would need real pagination before a high-volume
  organization's history grows past that in the selected range.
- `attendanceRate()`'s formula (on-time+late over on-time+late+absent,
  `on_leave` excluded from both) is a reporting convention this phase
  chose, not something the SRS specifies — flag for the Client if a
  different definition is expected.

## Earlier phases (condensed — see the migration files' own comments for full detail)

- **Phase 0 — Foundations**: Next.js/TS/Tailwind scaffold, design tokens,
  `organizations` table, CI. `0001_init.sql`.
- **Phase 1 — Auth, Roles & Employee Accounts** (FR-AUTH-01–10):
  `profiles` + RLS, login/change-password/complete-profile, Super Admin
  org creation, deactivate/reactivate. `0002_profiles_and_auth.sql`. Open
  gaps: temp-password auto-email is a stub pending an email provider;
  HR Admin vs Org Admin's account-creation boundary is an assumption.
- **Phase 2 — Attendance & GPS-Based Clock-In** (FR-ATT-01–10):
  `work_locations`/`attendance_events`/`attendance_days`/`audit_log`,
  `record_clock_event()` RPC (geofence + classification, server-side
  only, employees can't write these tables directly), offline clock-in
  queue (`localStorage`, not Background Sync — iOS Safari doesn't support
  it), installable PWA shell. `0003_attendance.sql`.
- **Phase 3 — Deduction & Payroll Engine** (FR-PAY-01–08): base salary,
  `organization_settings` (Admin-configurable rate/working-days),
  `deductions` ledger, `run_day_close()` (finalizes real Absent days +
  computes deductions, `service_role`-only — see that migration's
  comments for why this grant matters), payslip + payroll summary/CSV +
  reverse/manual-adjust. `0004_payroll.sql`. Statutory payroll
  (PAYE/NHIF/NSSF) is confirmed out of scope.
- **Phase 4 — Leave Management** (FR-LV-01–05): `leave_types`,
  `leave_requests` with an employee-side transition-guard trigger,
  balance computed on the fly, retroactive deduction reversal on
  approval. `0005_leave.sql`. Known simplification: full-day leave only,
  no overlap prevention.
- **Phase 5 — Communication & Notifications** (FR-COM-01–05, FR-NOT-01–04):
  in-app messaging (direct/broadcast/department) via `conversations`/
  `messages`, Supabase Realtime delivery, image attachments, and
  notification triggers on deductions/leave review/pending leave, plus an
  end-of-day summary folded into `run_day_close()`. `0006_messaging.sql`.
  Confirmed default, not an SRS decision: org staff see every
  conversation in their own organization (`can_access_conversation()`).

Run `npm run bootstrap:super-admin -- --name "..." --username ... --email ...`
once, against a real linked Supabase project, before any of this is
useful — nothing in the app can grant the very first `super_admin` role.

Once linked to a real Supabase project, also run `supabase/cron-setup.sql`
in the SQL Editor (if not already done in an earlier phase) so
`run_day_close()` — and, as of this phase, its FR-NOT-04 summary — fires
nightly.

## Getting started

### 1. Install and run locally (works right now, no Supabase needed yet)

```bash
npm install
npm run dev
```

Visit `http://localhost:3000`, `/design-system`, `/admin`, `/me`.

### 2. Connect a real Supabase project

```bash
npm install -g supabase        # if you don't have the CLI
supabase login
supabase link --project-ref <your-project-ref>
supabase db push                # applies supabase/migrations/*.sql
npm run db:types                # regenerates database.types.ts from the live schema
```

Copy `.env.example` to `.env.local` and fill in the real
`NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` (from the
Supabase dashboard → Project Settings → API) and
`SUPABASE_SERVICE_ROLE_KEY` (server-only).

Then, once, manually: run `supabase/cron-setup.sql`'s SQL in the
Supabase SQL Editor to schedule `run_day_close()` nightly.

For local Postgres/Auth/Studio instead of a hosted project:
`supabase start` (requires Docker), then use the URLs it prints.

### 3. Deploy

Push to GitHub, import into Vercel, set the same three env vars there
(Project Settings → Environment Variables, for both Preview and
Production). Every PR then gets a preview deployment automatically.

## Testing

```bash
npm test          # vitest — pure attendance/payroll/leave/messaging/reports formulas, 39 tests
```

`lib/attendance/classify.ts`/`geo.ts`, `lib/payroll/deductions.ts`, and
`lib/leave/working-days.ts` are kept as pure functions specifically so
they're unit-testable — each has a SQL counterpart (`record_clock_event()`,
`run_day_close()`, `leave_requests_compute_days()`) that's the actual
source of truth for what gets stored/billed. Keep both in sync by hand if
a formula ever changes; there's no shared-source-of-truth mechanism
between SQL and TypeScript here. `lib/messaging/format.ts` follows the
same pattern for display formatting, though it has no SQL counterpart —
it's purely a UI-layer helper, tested because it's easy to get the
direct-vs-broadcast-vs-department fallback logic subtly wrong.

## Project structure

```
src/
  app/
    login/, change-password/, complete-profile/   Auth flow pages
    api/attendance/clock/     Clock-in/out endpoint (offline queue target)
    api/attendance/export/    CSV export (FR-REP-01)
    api/payroll/export/        CSV export (FR-PAY-06, also linked from FR-REP-01)
    (admin)/          Admin route group — org_admin/hr_admin/super_admin
      admin/locations/         Work-location setup (FR-ATT-01)
      admin/employees/         Employee accounts, location + salary
      admin/attendance/override/   Manual attendance correction (FR-ATT-07)
      admin/leave/              Approve/reject leave requests (FR-LV-03)
      admin/messages/           Conversation list, thread, new direct/broadcast/department (FR-COM-01/02)
      admin/settings/           Payroll config, leave types, public holidays, day-close trigger
      admin/payroll/            Summary + per-employee deduction detail
      admin/reports/            Department/individual attendance trend, exports (FR-REP-01/02)
      admin/reports/audit/      Audit trail viewer (FR-REP-04)
    (employee)/        Employee route group — employee only
      me/                Home + Clock In/Out
      me/attendance/      History (FR-ATT-09)
      me/leave/            Balance, request form, request history
      me/payslip/          Deduction breakdown (FR-PAY-05)
      me/messages/         Conversation list, thread, message an Admin (FR-COM-01)
    (super-admin)/      Super Admin route group — organization management
    design-system/      Token/component showcase page (no auth required)
  components/
    ui/                Button, Card, Input, StatusBadge
    auth/, admin/, employee/, super-admin/   Feature components per area
    messaging/           MessageThread (Realtime + image upload, shared by both sides)
    notifications/       NotificationBell (Realtime, in both shells' headers)
  lib/
    auth/               Session/role guards, account-lifecycle actions
    attendance/          classify.ts/geo.ts (+ tests), offline-queue.ts, actions.ts
    payroll/
      deductions.ts, deductions.test.ts   Pure formulas + unit tests
      actions.ts                           Salary, settings, day-close, reversal
    leave/
      working-days.ts, working-days.test.ts   Pure working-day counter + tests
      actions.ts                                Submit, cancel, review
    messaging/
      format.ts, format.test.ts   Pure display-formatting helpers + tests
      actions.ts                    getOrCreateDirectConversation, createChannel, sendMessage
    notifications/
      actions.ts          markNotificationRead, markAllNotificationsRead
    reports/
      attendance-summary.ts, attendance-summary.test.ts   Pure group/rate helpers + tests
      actions.ts                                            createPublicHoliday, deletePublicHoliday
    supabase/
      client.ts, server.ts   Normal RLS-scoped clients
      admin.ts                Service-role client — server-only
    types/             database.types.ts (regenerate via npm run db:types)
  proxy.ts              Session-refresh (Next 16's replacement for middleware.ts)
public/
  manifest.json, sw.js, icon-*.png   PWA installability (Employee interface)
scripts/
  bootstrap-super-admin.ts   One-time first-Super-Admin creation
supabase/
  migrations/           Numbered SQL migrations — never edit by hand,
                         always a new migration file
  cron-setup.sql         Manual, one-time pg_cron scheduling
  config.toml            Local Supabase CLI config
```

## Migration workflow (from the Development Guide, Phase 0)

Every schema change is a new numbered file in `supabase/migrations/`,
checked into git — never a manual dashboard edit. Naming convention:
`NNNN_description.sql`, numbers zero-padded and sequential
(`0001_init.sql` ... `0007_reporting.sql`, ...).

## Multi-tenancy convention (read before writing any new table)

- Every business table gets an `organization_id` column. No exceptions.
- Every RLS policy checks `organization_id` first, then role.
- Super Admin bypass: `is_super_admin()` (defined in
  `0002_profiles_and_auth.sql`), referenced from every table's policies —
  never re-implemented inline. `is_org_staff()` / `current_org_id()` are
  the other two shared helpers.
- For any figure that feeds a downstream calculation an employee is
  incentivized to fudge (their own location, attendance status, or pay),
  don't rely on RLS alone. Give that role's client only a narrow
  `SECURITY DEFINER` RPC that re-derives the real value itself
  (`record_clock_event()`), and block direct table writes for that role
  entirely. RLS decides who may act; the RPC decides what the action
  produces.
- A cross-organization batch function (`run_day_close()`) is stricter
  still: it isn't organization-scoped at all, so it's granted to
  `service_role` only, never `authenticated` — the authorization check
  for "who may trigger this" belongs in the calling Next.js server
  action, not in the database grant.
- **New in Phase 4**: not every "only the owner should change this"
  case needs an RPC — `leave_requests` lets an employee's own session
  attempt an UPDATE at the RLS layer (broad `USING`/`WITH CHECK`), and a
  `BEFORE UPDATE` trigger (`leave_requests_guard_employee_update`) is
  what actually restricts what a non-admin editing their own row may do
  (only pending → cancelled, nothing else). This is a lighter-weight
  pattern than the SECURITY DEFINER RPC used for attendance/payroll —
  appropriate here because a leave request's own fields aren't
  money-relevant in the way clock-in coordinates or salary are; the
  actual payroll-affecting decision (approval) is still admin-only,
  enforced by the same trigger refusing any status change other than
  cancellation from a non-admin.
- Every phase's manual test pass should include: *can a user from
  Organization A ever see, query, or infer data from Organization B?*
  (and: *could a lower-privilege role's own session ever reach a status
  or value that should only be reachable by review/approval?*)
- **New in Phase 5**: a visibility rule that spans three tables
  (conversations, conversation_participants, messages) plus a Storage
  bucket is defined once, as a `SECURITY DEFINER` SQL function
  (`can_access_conversation()`), and every one of those four policies
  calls it rather than re-deriving the rule inline. Same "one helper,
  many callers" discipline as `is_super_admin()`/`is_org_staff()` from
  Phase 1 — when a visibility rule has more than one moving part
  (organization AND department AND participant-membership, in this
  case), a single tested function is much harder to get subtly wrong in
  one of four places than four copies of the same `OR` chain.
- **New in Phase 5**: notifications are never inserted by client code —
  every row comes from a `SECURITY DEFINER` trigger or from
  `run_day_close()` itself, and `notifications` has no `insert` RLS
  policy for `authenticated` at all. This closes off the obvious forgery
  case (a client crafting a fake "leave approved" notification) the same
  way deductions being server-side-only closes off a fabricated payslip
  figure.
- **New in Phase 6**: `public_holidays` has no `update` policy and no
  soft-deactivate `status` column the way `leave_types` does — nothing
  else references a holiday row, so a hard delete (fixing a wrong date)
  is safe here in a way it isn't for a leave type `leave_requests` may
  already point to.

## Next: Phase 7 — UAT, Hardening & Deployment

Per the Development Guide: a full regression pass against every FR-ID in
the SRS, cross-device GPS testing, an RLS/security pass (confirm no
salary or attendance logic is reachable/alterable from the client, and
that an org can never see another org's data), a load test at a
realistic employee-list size, then production deployment and admin
training. Warranty period begins at deployment per Agreement Clause 12.
