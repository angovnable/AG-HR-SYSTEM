import { describe, expect, it } from "vitest";
import { groupBellEntries, nairobiDateKey, parseKesFromBody } from "./group";

const n = (id: string, type: string, created_at: string, body = "") => ({ id, type, created_at, body });

describe("parseKesFromBody", () => {
  it("reads the amount from the admin notice", () => {
    expect(parseKesFromBody("Jane Wanjiru: 45 min late on 10 Mar, KES 75 deducted")).toBe(75);
    expect(parseKesFromBody("Cap Over: 301 min late on 10 Mar, counted as an absent day, KES 1,000 deducted")).toBe(1000);
    expect(parseKesFromBody("Ann: 3 min late, KES 96.15 deducted")).toBe(96.15);
    expect(parseKesFromBody("no amount here")).toBeNull();
  });
});

describe("groupBellEntries", () => {
  const morning = "2026-03-10T06:00:00Z";
  const items = [
    n("1", "lateness_deduction_admin", morning, "A: 45 min late on 10 Mar, KES 75 deducted"),
    n("2", "lateness_deduction_admin", morning, "B: 10 min late on 10 Mar, KES 50 deducted"),
    n("3", "day_close_summary", morning, "3 on time"),
    n("4", "lateness_deduction_admin", morning, "C: 301 min late on 10 Mar, counted as an absent day, KES 1,000 deducted"),
  ];

  it("collapses same-day lateness notices into one group at the newest member's place", () => {
    const entries = groupBellEntries(items);
    expect(entries.map((e) => e.kind)).toEqual(["group", "single"]);
    const group = entries[0];
    if (group.kind !== "group") throw new Error("expected group");
    expect(group.items.map((i) => i.id)).toEqual(["1", "2", "4"]); // every person stays reachable
    expect(group.totalKes).toBe(1125);
  });

  it("leaves a lone lateness notice and other types alone", () => {
    const entries = groupBellEntries([items[0], items[2]]);
    expect(entries.map((e) => e.kind)).toEqual(["single", "single"]);
  });

  it("does not merge different days", () => {
    const entries = groupBellEntries([
      n("1", "lateness_deduction_admin", "2026-03-10T06:00:00Z"),
      n("2", "lateness_deduction_admin", "2026-03-10T07:00:00Z"),
      n("3", "lateness_deduction_admin", "2026-03-09T06:00:00Z"),
    ]);
    expect(entries.map((e) => e.kind)).toEqual(["group", "single"]);
  });

  it("uses the Nairobi calendar day, not UTC", () => {
    // 21:30 UTC on the 9th is already the 10th in Nairobi (UTC+3)
    expect(nairobiDateKey("2026-03-09T21:30:00Z")).toBe("2026-03-10");
  });

  it("reports no total when any amount can't be read", () => {
    const [g] = groupBellEntries([
      n("1", "lateness_deduction_admin", morning, "A: KES 75 deducted"),
      n("2", "lateness_deduction_admin", morning, "weird body"),
    ]);
    if (g.kind !== "group") throw new Error("expected group");
    expect(g.totalKes).toBeNull();
  });
});
