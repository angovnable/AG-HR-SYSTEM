/**
 * Shared types for the Disciplinary module (Phase 14 — FR-DISC-01 to FR-DISC-07).
 *
 * Hand-maintained, same pattern as lib/types/enums.ts — the DB columns are
 * text + CHECK constraints, not Postgres ENUMs, so codegen doesn't narrow
 * them from string.
 */

export type CaseType = "warning" | "show_cause" | "hearing";
export type CaseStatus = "open" | "resolved";

export const CASE_TYPE_LABEL: Record<CaseType, string> = {
  warning: "Written Warning",
  show_cause: "Show-Cause Notice",
  hearing: "Disciplinary Hearing",
};

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  open: "Open",
  resolved: "Resolved",
};

/**
 * Pipeline order shown in the "raise case" type selector — from lightest
 * to most formal, matching typical HR escalation order.
 */
export const CASE_TYPE_ORDER: CaseType[] = ["warning", "show_cause", "hearing"];
