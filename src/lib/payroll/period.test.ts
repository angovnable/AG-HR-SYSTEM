import { describe, expect, it } from "vitest";
import {
  canClosePeriod,
  currentPeriod,
  nairobiToday,
  periodBounds,
  periodCloseAllowedAt,
  resolvePeriod,
} from "./period";

describe("Nairobi month boundary", () => {
  it("21:30 UTC on 31 Mar is already 1 Apr in Nairobi", () => {
    const t = new Date("2024-03-31T21:30:00Z");
    expect(nairobiToday(t)).toBe("2024-04-01");
    expect(currentPeriod(t)).toBe("2024-04");
  });
  it("20:59 UTC on 31 Mar is still March", () => {
    expect(currentPeriod(new Date("2024-03-31T20:59:00Z"))).toBe("2024-03");
  });
});

describe("periodBounds", () => {
  it("handles leap February and 31-day months", () => {
    expect(periodBounds("2024-02")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
    expect(periodBounds("2025-02").end).toBe("2025-02-28");
    expect(periodBounds("2024-12")).toEqual({ start: "2024-12-01", end: "2024-12-31" });
  });
});

describe("resolvePeriod", () => {
  it("falls back to the current Nairobi month for missing or invalid input", () => {
    const now = new Date("2024-03-31T22:00:00Z");
    expect(resolvePeriod(undefined, now).period).toBe("2024-04");
    expect(resolvePeriod("2024-13", now).period).toBe("2024-04");
    expect(resolvePeriod("garbage", now).period).toBe("2024-04");
    expect(resolvePeriod("2024-01", now).start).toBe("2024-01-01");
  });
});

describe("close window", () => {
  it("opens at 04:00 EAT (01:00 UTC) the day after month end", () => {
    expect(periodCloseAllowedAt("2024-03").toISOString()).toBe("2024-04-01T01:00:00.000Z");
    expect(canClosePeriod("2024-03", new Date("2024-04-01T00:59:00Z"))).toBe(false);
    expect(canClosePeriod("2024-03", new Date("2024-04-01T01:00:00Z"))).toBe(true);
  });
  it("a running month cannot be closed", () => {
    expect(canClosePeriod("2024-03", new Date("2024-03-20T10:00:00Z"))).toBe(false);
  });
});
