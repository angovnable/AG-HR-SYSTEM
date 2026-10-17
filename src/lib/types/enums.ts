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
 *   NotificationType - notifications.type           - 0006_messaging.sql,
 *                      widened by 0012_document_management.sql to add
 *                      'document_expiring'/'contract_expiring', and by
 *                      0018_messaging_repair.sql to add 'new_message', and by
 *                      0021_pay_periods.sql to add 'pay_period_blocked', and by
 *                      0023_pay_event_notifications.sql to add 'bonus_awarded',
 *                      'bonus_reversed', 'deduction_reversed', 'pay_summary',
 *                      and by 0025_bulk_payslip_runs.sql to add 'payslip_ready',
 *                      and by 0028_scaled_lateness_deduction.sql to add
 *                      'lateness_deduction_admin', and by
 *                      0030_company_closures.sql to add 'company_closure', and by
 *                      0031_overtime.sql to add 'overtime_pending',
 *                      'overtime_approved', 'overtime_rejected' and
 *                      'overtime_reversed', and by 0033_night_shifts.sql to add
 *                      'night_shift_applied', 'night_shift_approved',
 *                      'night_shift_rejected' and 'night_shift_reversed'
 *   PayPeriodStatus  - pay_periods.status             - 0021_pay_periods.sql
 *   EmploymentType   - profiles.employment_type      - 0011_org_structure.sql
 *   DocumentType     - employee_documents.document_type - 0012_document_management.sql
 *   ReviewType       - performance_reviews.review_type  - 0013_performance.sql
 *   ReviewStatus     - performance_reviews.status        - 0013_performance.sql
 *   KpiTargetType    - kpi_definitions.target_type       - 0013_performance.sql
 *   ReviewCycle      - organization_settings.performance_review_cycle - 0013_performance.sql
 *   JobPostingStatus - job_postings.status          - 0014_recruitment_onboarding.sql
 *   ApplicationStatus- applications.status           - 0014_recruitment_onboarding.sql
 *   OnboardingChecklistStatus - onboarding_checklists.status - 0014_recruitment_onboarding.sql
 *                      (same 'active'/'inactive' shape as RowStatus above,
 *                      kept as its own alias for readability at call sites)
 *   TrainingStatus   - trainings.status              - 0015_training.sql
 *   DocumentType     - widened again by 0015_training.sql to add
 *                      'training_certificate'
 */

export type Role = "super_admin" | "org_admin" | "hr_admin" | "employee";

export type RowStatus = "active" | "inactive";

export type EventType = "clock_in" | "clock_out";

export type AttendanceStatus = "on_time" | "late" | "absent" | "on_leave";

export type DeductionType = "late" | "absent" | "manual";

export type ConversationType = "direct" | "broadcast" | "department" | "group";

export type NotificationType =
  | "deduction_applied"
  | "leave_reviewed"
  | "leave_pending"
  | "day_close_summary"
  | "document_expiring"
  | "contract_expiring"
  | "new_message"
  | "pay_period_blocked"
  | "bonus_awarded"
  | "bonus_reversed"
  | "deduction_reversed"
  | "pay_summary"
  | "payslip_ready"
  | "lateness_deduction_admin"
  | "company_closure"
  | "overtime_pending"
  | "overtime_approved"
  | "overtime_rejected"
  | "overtime_reversed"
  | "night_shift_applied"
  | "night_shift_approved"
  | "night_shift_rejected"
  | "night_shift_reversed";

export type PayPeriodStatus = "open" | "closed";

export type EmploymentType = "permanent" | "contract" | "probation" | "intern";

/** hr_admin/org_admin-only even to view — see employee_documents' comment
 *  in 0012_document_management.sql for why 'warning_letter' is singled out. */
export const RESTRICTED_DOCUMENT_TYPES = ["warning_letter"] as const;

export type DocumentType =
  | "id_passport"
  | "certificate"
  | "contract"
  | "appointment_letter"
  | "payslip"
  | "warning_letter"
  | "training_certificate"
  | "other";

export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
  id_passport: "ID / Passport",
  certificate: "Certificate",
  contract: "Contract",
  appointment_letter: "Appointment letter",
  payslip: "Payslip",
  warning_letter: "Warning letter",
  training_certificate: "Training certificate",
  other: "Other",
};

export type ReviewType = "self" | "manager";

export type ReviewStatus = "draft" | "submitted" | "acknowledged";

export type KpiTargetType = "rating" | "numeric" | "percentage" | "boolean";

export const KPI_TARGET_TYPE_LABEL: Record<KpiTargetType, string> = {
  rating: "Rating (1-5)",
  numeric: "Numeric",
  percentage: "Percentage",
  boolean: "Yes / No",
};

export type ReviewCycle = "quarterly" | "annual";

export type JobPostingStatus = "open" | "closed";

export type ApplicationStatus =
  | "applied"
  | "shortlisted"
  | "interviewing"
  | "offered"
  | "rejected"
  | "hired";

export const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
  applied: "Applied",
  shortlisted: "Shortlisted",
  interviewing: "Interviewing",
  offered: "Offered",
  rejected: "Rejected",
  hired: "Hired",
};

/** Pipeline order shown left-to-right on the kanban-style application view. */
export const APPLICATION_STATUS_ORDER: ApplicationStatus[] = [
  "applied",
  "shortlisted",
  "interviewing",
  "offered",
  "hired",
  "rejected",
];

export type OnboardingChecklistStatus = RowStatus;

export type TrainingStatus = "scheduled" | "completed" | "cancelled";

export const TRAINING_STATUS_LABEL: Record<TrainingStatus, string> = {
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
};
