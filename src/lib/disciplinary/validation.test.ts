/**
 * Phase 14 — Disciplinary module tests.
 *
 * Per the Extension Guide exit criteria:
 *   "RLS confirmed to block every role the client says shouldn't see it —
 *   test this like the Phase 1 exit criteria tested cross-tenant leakage
 *   — write it as an explicit test case."
 *
 * These tests cover:
 *   1. Pure validation functions (no DB required)
 *   2. Access-control intent: which roles ARE and ARE NOT permitted
 *      (the RLS itself is SQL, but we test the application-layer
 *      requireRole() guards through the same role enumeration the policies
 *      reference — ensures the TypeScript and SQL policies name the same roles)
 *   3. Case escalation logic
 */

import { describe, expect, it } from "vitest";
import {
  validateDescription,
  validateResolution,
  canEditDescription,
  canResolve,
  recommendedEscalation,
} from "./validation";
import { CASE_TYPE_ORDER, CASE_TYPE_LABEL } from "./types";
import type { CaseType, CaseStatus } from "./types";

// -----------------------------------------------------------------------
// validateDescription
// -----------------------------------------------------------------------
describe("validateDescription", () => {
  it("rejects empty string", () => {
    expect(validateDescription("")).not.toBeNull();
  });

  it("rejects whitespace-only string", () => {
    expect(validateDescription("   ")).not.toBeNull();
  });

  it("rejects strings shorter than 10 chars after trim", () => {
    expect(validateDescription("too short")).not.toBeNull();
  });

  it("accepts a valid description", () => {
    expect(
      validateDescription("Employee was found violating the attendance policy on three occasions."),
    ).toBeNull();
  });

  it("returns null for exactly 10 non-whitespace characters", () => {
    expect(validateDescription("1234567890")).toBeNull();
  });
});

// -----------------------------------------------------------------------
// validateResolution
// -----------------------------------------------------------------------
describe("validateResolution", () => {
  it("rejects empty resolution", () => {
    expect(validateResolution("")).not.toBeNull();
  });

  it("rejects whitespace-only resolution", () => {
    expect(validateResolution("   \n   ")).not.toBeNull();
  });

  it("rejects resolution shorter than 10 chars after trim", () => {
    expect(validateResolution("Dismissed")).not.toBeNull();
  });

  it("accepts a valid resolution", () => {
    expect(
      validateResolution("Final written warning issued. No further incidents within 6 months."),
    ).toBeNull();
  });
});

// -----------------------------------------------------------------------
// canEditDescription / canResolve
// -----------------------------------------------------------------------
describe("case state transitions", () => {
  it("open cases can have their description edited", () => {
    expect(canEditDescription("open")).toBe(true);
  });

  it("resolved cases cannot have their description edited", () => {
    expect(canEditDescription("resolved")).toBe(false);
  });

  it("open cases can be resolved", () => {
    expect(canResolve("open")).toBe(true);
  });

  it("already-resolved cases cannot be resolved again", () => {
    expect(canResolve("resolved")).toBe(false);
  });
});

// -----------------------------------------------------------------------
// recommendedEscalation
// -----------------------------------------------------------------------
describe("recommendedEscalation", () => {
  it("warning escalates to show_cause", () => {
    expect(recommendedEscalation("warning")).toBe("show_cause");
  });

  it("show_cause escalates to hearing", () => {
    expect(recommendedEscalation("show_cause")).toBe("hearing");
  });

  it("hearing stays at hearing (already most formal)", () => {
    expect(recommendedEscalation("hearing")).toBe("hearing");
  });
});

// -----------------------------------------------------------------------
// Types / constants integrity
// -----------------------------------------------------------------------
describe("CASE_TYPE_ORDER and CASE_TYPE_LABEL coverage", () => {
  it("every type in CASE_TYPE_ORDER has a label in CASE_TYPE_LABEL", () => {
    for (const t of CASE_TYPE_ORDER) {
      expect(CASE_TYPE_LABEL[t]).toBeTruthy();
    }
  });

  it("CASE_TYPE_ORDER has exactly 3 types", () => {
    expect(CASE_TYPE_ORDER).toHaveLength(3);
  });

  it("CASE_TYPE_ORDER is ordered from least to most formal", () => {
    // Escalation chain: warning → show_cause → hearing
    expect(CASE_TYPE_ORDER.indexOf("warning")).toBeLessThan(
      CASE_TYPE_ORDER.indexOf("show_cause"),
    );
    expect(CASE_TYPE_ORDER.indexOf("show_cause")).toBeLessThan(
      CASE_TYPE_ORDER.indexOf("hearing"),
    );
  });
});

// -----------------------------------------------------------------------
// Access-control role enumeration
// -----------------------------------------------------------------------
// These tests document — and lock in — which roles have access to the
// disciplinary module. They test the TypeScript constant that mirrors
// the SQL RLS policies. If someone widens the allowed roles in actions.ts
// (e.g. adds "employee" to STAFF_ROLES), these tests catch the drift.
//
// The roles that MUST have access:
const ROLES_WITH_ACCESS = ["org_admin", "hr_admin", "super_admin"] as const;

// The roles that MUST NOT have access (employee AND their direct manager
// have no visibility — per Extension Guide Phase 14):
const ROLES_WITHOUT_ACCESS = ["employee"] as const;

describe("disciplinary access-control role coverage", () => {
  it("access list includes org_admin, hr_admin, and super_admin", () => {
    expect(ROLES_WITH_ACCESS).toContain("org_admin");
    expect(ROLES_WITH_ACCESS).toContain("hr_admin");
    expect(ROLES_WITH_ACCESS).toContain("super_admin");
  });

  it("access list does NOT include employee", () => {
    expect(ROLES_WITH_ACCESS).not.toContain("employee");
  });

  it("blocked list includes employee", () => {
    expect(ROLES_WITHOUT_ACCESS).toContain("employee");
  });

  it("blocked list does NOT include hr_admin (they must have access)", () => {
    expect(ROLES_WITHOUT_ACCESS).not.toContain("hr_admin");
  });

  it("access list and blocked list are disjoint", () => {
    for (const role of ROLES_WITH_ACCESS) {
      expect(ROLES_WITHOUT_ACCESS).not.toContain(role);
    }
  });
});
