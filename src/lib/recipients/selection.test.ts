import { describe, expect, it } from "vitest";
import {
  addAll, departmentState, describeSelection, filterRecipients, removeAll, toggleDepartment, toggleOne,
  type Recipient,
} from "./selection";

const r = (id: string, name: string, dept: string | null, loc: string | null = null, title: string | null = null, role = "employee"): Recipient =>
  ({ id, full_name: name, job_title: title, role, department_id: dept, work_location_id: loc });

const people = [
  r("1", "Eve Mwangi", "sales", "hq", "Account Manager"),
  r("2", "Eli Otieno", "sales", "branch"),
  r("3", "Edd Kamau", "ops", "hq", "Driver"),
  r("4", "Ena Wanjiru", null, "hq"),
];
const names = new Map([["sales", "Sales"], ["ops", "Operations"]]);

describe("filterRecipients", () => {
  const none = { query: "", locationId: "", role: "" };
  it("returns everyone with no filter", () => expect(filterRecipients(people, none)).toHaveLength(4));
  it("matches name, job title and department name, case-insensitively", () => {
    expect(filterRecipients(people, { ...none, query: "MWANGI" }).map((p) => p.id)).toEqual(["1"]);
    expect(filterRecipients(people, { ...none, query: "driver" }).map((p) => p.id)).toEqual(["3"]);
    expect(filterRecipients(people, { ...none, query: "operations" }, names).map((p) => p.id)).toEqual(["3"]);
  });
  it("combines location and query", () => {
    expect(filterRecipients(people, { ...none, locationId: "hq", query: "e" }, names).map((p) => p.id)).toEqual(["1", "3", "4"]);
  });
  it("filters by role", () => {
    const mixed = [...people, r("5", "Hal HR", null, null, null, "hr_admin")];
    expect(filterRecipients(mixed, { ...none, role: "hr_admin" }).map((p) => p.id)).toEqual(["5"]);
  });
});

describe("selection helpers", () => {
  it("toggles one", () => {
    expect(toggleOne(["1"], "2")).toEqual(["1", "2"]);
    expect(toggleOne(["1", "2"], "1")).toEqual(["2"]);
  });
  it("addAll de-duplicates and keeps order; removeAll removes", () => {
    expect(addAll(["2"], ["1", "2", "3"])).toEqual(["2", "1", "3"]);
    expect(removeAll(["1", "2", "3"], ["2"])).toEqual(["1", "3"]);
  });
  it("reports department state", () => {
    expect(departmentState([], people, "sales")).toBe("none");
    expect(departmentState(["1"], people, "sales")).toBe("some");
    expect(departmentState(["1", "2"], people, "sales")).toBe("all");
    expect(departmentState(["1", "2"], people, "empty")).toBe("none");
  });
  it("toggling a department selects all its members, then deselects them", () => {
    const on = toggleDepartment(["3"], people, "sales");
    expect(on.sort()).toEqual(["1", "2", "3"]);
    expect(toggleDepartment(on, people, "sales").sort()).toEqual(["3"]);
  });
  it("toggling a partly-selected department completes it", () => {
    expect(toggleDepartment(["1"], people, "sales").sort()).toEqual(["1", "2"]);
  });
  it("selecting two departments combines them", () => {
    const both = toggleDepartment(toggleDepartment([], people, "sales"), people, "ops");
    expect(both.sort()).toEqual(["1", "2", "3"]);
  });
});

describe("describeSelection", () => {
  const depts = [{ id: "sales", name: "Sales" }, { id: "ops", name: "Operations" }];
  it("names whole departments and counts the rest", () => {
    expect(describeSelection(["1", "2", "4"], people, depts)).toBe("Departments: Sales; 1 others");
  });
  it("handles purely individual picks and empty", () => {
    expect(describeSelection(["1", "4"], people, depts)).toBe("2 individually");
    expect(describeSelection([], people, depts)).toBe("");
  });
});
