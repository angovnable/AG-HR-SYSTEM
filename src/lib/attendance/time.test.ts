import { describe, expect, it } from "vitest";
import {
  describeClockSkew,
  describeTimeFlag,
  estimateServerOffsetMs,
  formatClockTime,
  nairobiDateString,
  startOfNairobiDay,
} from "./time";

describe("formatClockTime", () => {
  it("shows Nairobi time regardless of the host timezone (05:03Z = 08:03 EAT)", () => {
    expect(formatClockTime("2026-03-10T05:03:00Z")).toBe("08:03");
  });

  it("can include seconds", () => {
    expect(formatClockTime("2026-03-10T05:03:09Z", true)).toBe("08:03:09");
  });

  it("uses a 24-hour clock with no AM/PM and rolls past midnight correctly", () => {
    expect(formatClockTime("2026-03-10T21:30:00Z")).toBe("00:30");
    expect(formatClockTime("2026-03-10T18:05:00Z")).toBe("21:05");
  });

  it("returns an empty string for an invalid date instead of 'Invalid Date'", () => {
    expect(formatClockTime("not a date")).toBe("");
  });
});

describe("nairobiDateString", () => {
  it("is the Nairobi calendar date, which is ahead of UTC after 21:00Z", () => {
    expect(nairobiDateString("2026-03-10T20:59:59Z")).toBe("2026-03-10");
    expect(nairobiDateString("2026-03-10T21:00:00Z")).toBe("2026-03-11");
  });

  it("matches the work_date the database would assign (00:30 EAT belongs to the new day)", () => {
    expect(nairobiDateString("2026-03-10T21:30:00Z")).toBe("2026-03-11");
  });
});

describe("startOfNairobiDay", () => {
  it("is midnight EAT, i.e. 21:00Z the previous evening", () => {
    expect(startOfNairobiDay("2026-03-10T05:03:00Z").toISOString()).toBe("2026-03-09T21:00:00.000Z");
  });

  it("for 00:30 EAT it is the start of that same Nairobi day, not the UTC day", () => {
    expect(startOfNairobiDay("2026-03-10T21:30:00Z").toISOString()).toBe("2026-03-10T21:00:00.000Z");
  });
});

describe("estimateServerOffsetMs", () => {
  it("is 0 when the phone agrees with the server", () => {
    expect(estimateServerOffsetMs([{ sentAt: 1000, receivedAt: 1200, serverTime: 1100 }])).toBe(0);
  });

  it("is positive when the phone is behind (add it to Date.now() to get server time)", () => {
    // Phone thinks 1000..1200; server says 61_100 at the midpoint => phone is 60s behind.
    expect(estimateServerOffsetMs([{ sentAt: 1000, receivedAt: 1200, serverTime: 61_100 }])).toBe(60_000);
  });

  it("is negative when the phone is ahead", () => {
    expect(estimateServerOffsetMs([{ sentAt: 100_000, receivedAt: 100_200, serverTime: 40_100 }])).toBe(-60_000);
  });

  it("prefers the sample with the shortest round trip", () => {
    const offset = estimateServerOffsetMs([
      { sentAt: 0, receivedAt: 4000, serverTime: 5000 }, // slow, so noisy: offset 3000
      { sentAt: 10_000, receivedAt: 10_100, serverTime: 10_050 }, // fast: offset 0
    ]);
    expect(offset).toBe(0);
  });

  it("ignores impossible samples and returns null when none are usable", () => {
    expect(estimateServerOffsetMs([])).toBeNull();
    expect(estimateServerOffsetMs([{ sentAt: 500, receivedAt: 100, serverTime: 300 }])).toBeNull();
    expect(estimateServerOffsetMs([{ sentAt: 0, receivedAt: 100, serverTime: Number.NaN }])).toBeNull();
  });
});

describe("describeClockSkew", () => {
  it("says nothing for a clock within two minutes", () => {
    expect(describeClockSkew(0)).toBeNull();
    expect(describeClockSkew(119_000)).toBeNull();
    expect(describeClockSkew(-120_000)).toBeNull();
  });

  it("warns when the phone is behind and says the server time is used", () => {
    const text = describeClockSkew(5 * 60_000);
    expect(text).toContain("5 minutes");
    expect(text).toContain("behind");
    expect(text).toContain("server's time");
  });

  it("warns when the phone is ahead", () => {
    expect(describeClockSkew(-10 * 60_000)).toContain("ahead of");
  });

  it("switches to hours for a large error such as a wrong timezone", () => {
    expect(describeClockSkew(3 * 3_600_000)).toContain("3 hours");
  });
});

describe("describeTimeFlag", () => {
  it("explains a skewed phone clock with direction and size", () => {
    expect(describeTimeFlag("device_clock_skew", 600)).toContain("10 min ahead");
    expect(describeTimeFlag("device_clock_skew", -259_200)).toContain("72 h behind");
  });

  it("explains offline and rejected-offline taps differently", () => {
    expect(describeTimeFlag("offline_queued", null)).toContain("offline");
    expect(describeTimeFlag("queued_time_rejected", null)).toContain("reached the server");
  });

  it("never returns an empty string", () => {
    expect(describeTimeFlag(null, null)).not.toBe("");
    expect(describeTimeFlag("device_clock_skew", null)).not.toBe("");
  });
});
