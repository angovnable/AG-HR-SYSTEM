/**
 * Hand-maintained literal-union types for every "enum-like" column in the
 * schema.
 *
 * WHY THIS FILE EXISTS: none of these columns are real Postgres ENUMs —
 * each is a `text` column with a CHECK (... in (...)) constraint instead
 * (see the source-of-truth list below). `supabase gen types typescript`
 * only populates the `Enums` block of database.types.ts for actual
 * Postgres ENUM types, so every one of these columns comes out of
 * codegen as a plain `string`, and database.types.ts's `Enums` block is
 * empty. That file is auto-generated (`npm run db:types`) and gets
 * fully overwritten on every regeneration, so any type narrowing added
 * by hand directly to it would be silently wiped the next time someone
 * runs that script.
 *
 * This file is never touched by `supabase gen types` and is the place to
 * add/adjust a union when a CHECK constraint changes. If a future
 * migration converts one of these columns to a real Postgres ENUM,
 * database.types.ts will start generating it under `Enums` on its own —
 * at that point the corresponding type below should be re-pointed to
 * `Database["public"]["Enums"]["..."]` (or removed) rather than kept as
 * a second, possibly-drifted source of truth.
 *
 * Source-of-truth CHECK constraints (supabase/migrations/):
 *   Role             - profiles.role              - 0002_profiles_and_auth.sql
 *   RowStatus        - profiles.status             - 0002_profiles_and_auth.sql
 *                      (same 'active'/'inactive' shape reused by
 *                      organizations.status [0001], work_locations.status
 *                      [0003], and leave_types.status [0005])
 *   EventType        - attendance_events.event_type - 0003_attendance.sql
 *   AttendanceStatus - attendance_days.status       - 0003_attendance.sql,
 *                      widened by 0005_leave.sql (dropped + re-added the
 *                      check constraint to add 'on_leave')
 *   DeductionType    - deductions.deduction_type    - 0004_payroll.sql
 *   ConversationType - conversations.type           - 0006_messaging.sql
 *   NotificationType - notifications.type           - 0006_messaging.sql
 *   EmploymentType   - profiles.employment_type      - 0011_org_structure.sql
 */

export type Role = "super_admin" | "org_admin" | "hr_admin" | "employee";

export type RowStatus = "active" | "inactive";

export type EventType = "clock_in" | "clock_out";

export type AttendanceStatus = "on_time" | "late" | "absent" | "on_leave";

export type DeductionType = "late" | "absent" | "manual";

export type ConversationType = "direct" | "broadcast" | "department";

export type NotificationType =
  | "deduction_applied"
  | "leave_reviewed"
  | "leave_pending"
  | "day_close_summary";

export type EmploymentType = "permanent" | "contract" | "probation" | "intern";
