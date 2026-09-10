import { describe, expect, it } from "vitest";
import { classifyClockIn } from "./classify";

describe("classifyClockIn", () => {
  it("is on time exactly at the official start time", () => {
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: "08:00" }),
    ).toEqual({ status: "on_time", minutesLate: 0 });
  });

  it("is on time exactly at the edge of the grace period", () => {
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: "08:10" }),
    ).toEqual({ status: "on_time", minutesLate: 0 });
  });

  it("is late one minute past the grace period", () => {
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: "08:11" }),
    ).toEqual({ status: "late", minutesLate: 1 });
  });

  it("computes minutes late correctly well past the grace period", () => {
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: "09:35" }),
    ).toEqual({ status: "late", minutesLate: 85 });
  });

  it("is on time for an early arrival", () => {
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: "07:45" }),
    ).toEqual({ status: "on_time", minutesLate: 0 });
  });

  it("accepts a Date for clockInTime", () => {
    const clockIn = new Date();
    clockIn.setHours(8, 20, 0, 0);
    expect(
      classifyClockIn({ startTime: "08:00", gracePeriodMinutes: 10, clockInTime: clockIn }),
    ).toEqual({ status: "late", minutesLate: 10 });
  });
});
