import { describe, expect, it } from "vitest";
import { attendanceRate, groupAttendanceCounts } from "./attendance-summary";

type Row = { status: "on_time" | "late" | "absent" | "on_leave"; department: string | null };

const rows: Row[] = [
  { status: "on_time", department: "Operations" },
  { status: "on_time", department: "Operations" },
  { status: "late", department: "Operations" },
  { status: "absent", department: "Operations" },
  { status: "on_time", department: "Finance" },
  { status: "on_leave", department: "Finance" },
  { status: "on_time", department: null },
];

describe("groupAttendanceCounts", () => {
  it("tallies each group's statuses independently", () => {
    const groups = groupAttendanceCounts(
      rows,
      (r) => r.status,
      (r) => r.department ?? "Unassigned",
    );

    expect(groups.get("Operations")).toEqual({ onTime: 2, late: 1, absent: 1, onLeave: 0 });
    expect(groups.get("Finance")).toEqual({ onTime: 1, late: 0, absent: 0, onLeave: 1 });
    expect(groups.get("Unassigned")).toEqual({ onTime: 1, late: 0, absent: 0, onLeave: 0 });
  });

  it("returns an empty map for no rows", () => {
    expect(groupAttendanceCounts([], (r: Row) => r.status, (r: Row) => r.department ?? "").size).toBe(0);
  });
});

describe("attendanceRate", () => {
  it("computes on_time+late over on_time+late+absent, as a percentage", () => {
    expect(attendanceRate({ onTime: 2, late: 1, absent: 1, onLeave: 0 })).toBe(75);
  });

  it("excludes on_leave from both numerator and denominator", () => {
    expect(attendanceRate({ onTime: 1, late: 0, absent: 0, onLeave: 5 })).toBe(100);
  });

  it("returns 0 rather than dividing by zero when there are no countable days", () => {
    expect(attendanceRate({ onTime: 0, late: 0, absent: 0, onLeave: 3 })).toBe(0);
    expect(attendanceRate({ onTime: 0, late: 0, absent: 0, onLeave: 0 })).toBe(0);
  });

  it("rounds to one decimal place", () => {
    expect(attendanceRate({ onTime: 1, late: 0, absent: 2, onLeave: 0 })).toBe(33.3);
  });
});
