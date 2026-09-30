import { describe, expect, it } from "vitest";
import { buildDepartmentResolver, departmentOnDate, type DepartmentChange } from "./department-history";

const SALES = "dept-sales";
const OPS = "dept-ops";
const FIN = "dept-fin";

function change(from: string | null, to: string | null, effective: string, created = `${effective}T08:00:00Z`): DepartmentChange {
  return { from_department_id: from, to_department_id: to, effective_date: effective, created_at: created };
}

describe("departmentOnDate", () => {
  it("returns the current department when the employee was never moved", () => {
    expect(departmentOnDate([], SALES, "2020-01-01")).toBe(SALES);
    expect(departmentOnDate([], null, "2026-09-01")).toBeNull();
  });

  it("returns the department before the first change for earlier dates", () => {
    const changes = [change(SALES, OPS, "2026-09-15")];
    expect(departmentOnDate(changes, OPS, "2026-09-14")).toBe(SALES);
    expect(departmentOnDate(changes, OPS, "2020-01-01")).toBe(SALES);
  });

  it("switches on the effective date itself", () => {
    const changes = [change(SALES, OPS, "2026-09-15")];
    expect(departmentOnDate(changes, OPS, "2026-09-15")).toBe(OPS);
    expect(departmentOnDate(changes, OPS, "2027-01-01")).toBe(OPS);
  });

  it("walks a chain of moves regardless of input order", () => {
    const changes = [change(OPS, FIN, "2026-10-01"), change(SALES, OPS, "2026-09-15")];
    expect(departmentOnDate(changes, FIN, "2026-09-01")).toBe(SALES);
    expect(departmentOnDate(changes, FIN, "2026-09-20")).toBe(OPS);
    expect(departmentOnDate(changes, FIN, "2026-10-02")).toBe(FIN);
  });

  it("uses the later recording when two moves share an effective date", () => {
    const changes = [
      change(SALES, OPS, "2026-09-15", "2026-09-15T08:00:00Z"),
      change(OPS, FIN, "2026-09-15", "2026-09-15T09:00:00Z"),
    ];
    expect(departmentOnDate(changes, FIN, "2026-09-15")).toBe(FIN);
  });

  it("honours a move to 'no department'", () => {
    const changes = [change(SALES, null, "2026-09-15")];
    expect(departmentOnDate(changes, null, "2026-09-20")).toBeNull();
    expect(departmentOnDate(changes, null, "2026-09-01")).toBe(SALES);
  });

  it("does not mutate its input", () => {
    const changes = [change(OPS, FIN, "2026-10-01"), change(SALES, OPS, "2026-09-15")];
    const snapshot = JSON.stringify(changes);
    departmentOnDate(changes, FIN, "2026-09-20");
    expect(JSON.stringify(changes)).toBe(snapshot);
  });
});

describe("buildDepartmentResolver", () => {
  const resolver = buildDepartmentResolver(
    [
      { id: SALES, name: "Sales" },
      { id: OPS, name: "Ops" },
    ],
    [{ employee_id: "e1", ...change(SALES, OPS, "2026-09-15") }],
  );

  it("names departments and tolerates unknown / empty ids", () => {
    expect(resolver.nameOf(SALES)).toBe("Sales");
    expect(resolver.nameOf("nope")).toBeNull();
    expect(resolver.nameOf(null)).toBeNull();
  });

  it("answers per employee and date", () => {
    expect(resolver.nameOn("e1", OPS, "2026-09-01")).toBe("Sales");
    expect(resolver.nameOn("e1", OPS, "2026-09-30")).toBe("Ops");
    expect(resolver.nameOn("e2", SALES, "2026-09-01")).toBe("Sales"); // never moved
    expect(resolver.nameOn("e3", null, "2026-09-01")).toBeNull();
  });
});
