/**
 * Pure, side-effect-free validation helpers for the disciplinary module.
 * Split from actions.ts so they can be unit-tested without mocking Supabase.
 *
 * The same rules are enforced again in actions.ts (defense-in-depth), but
 * having testable pure functions is the same pattern the payroll module uses
 * for deduction calculations (lib/payroll/deductions.ts).
 */

import type { CaseType, CaseStatus } from "./types";

/** Returns a human-readable error if the description is invalid, or null. */
export function validateDescription(description: string): string | null {
  if (!description || !description.trim()) {
    return "Provide a description of the disciplinary matter.";
  }
  if (description.trim().length < 10) {
    return "Description is too short — provide enough detail to understand the matter.";
  }
  return null;
}

/** Returns a human-readable error if the resolution is invalid, or null. */
export function validateResolution(resolution: string): string | null {
  if (!resolution || !resolution.trim()) {
    return "Provide the resolution / hearing outcome before resolving.";
  }
  if (resolution.trim().length < 10) {
    return "Resolution is too short — describe the outcome.";
  }
  return null;
}

/**
 * Returns true if a case can be updated (description edit, file attachment).
 * Note: resolved cases can still receive attachments (evidence can be added
 * post-resolution), but description edits are blocked on resolved cases.
 */
export function canEditDescription(status: CaseStatus): boolean {
  return status === "open";
}

/** Returns true if a case can be resolved. */
export function canResolve(status: CaseStatus): boolean {
  return status === "open";
}

/**
 * Case escalation logic: given an existing open case type for an employee,
 * returns the recommended next case type to escalate to.
 * Used in the "raise case" form to pre-fill a sensible default when a
 * prior open case exists.
 */
export function recommendedEscalation(existingType: CaseType): CaseType {
  switch (existingType) {
    case "warning":
      return "show_cause";
    case "show_cause":
      return "hearing";
    case "hearing":
      return "hearing"; // already at the most formal level
  }
}
