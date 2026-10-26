import { describe, expect, it } from "vitest";
import { canResetPassword } from "./password-reset-rules";

describe("canResetPassword", () => {
  it("lets an HR admin reset employees only", () => {
    expect(canResetPassword("hr_admin", "employee")).toBe(true);
    expect(canResetPassword("hr_admin", "hr_admin")).toBe(false);
    expect(canResetPassword("hr_admin", "org_admin")).toBe(false);
  });

  it("lets an org admin reset employees and HR admins, not other org admins", () => {
    expect(canResetPassword("org_admin", "employee")).toBe(true);
    expect(canResetPassword("org_admin", "hr_admin")).toBe(true);
    expect(canResetPassword("org_admin", "org_admin")).toBe(false);
    expect(canResetPassword("org_admin", "super_admin")).toBe(false);
  });

  it("lets only the super admin reset an org admin", () => {
    expect(canResetPassword("super_admin", "org_admin")).toBe(true);
  });

  it("never lets an employee reset anyone", () => {
    expect(canResetPassword("employee", "employee")).toBe(false);
  });
});
