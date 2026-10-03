import { describe, expect, it } from "vitest";
import {
  BATCH_CHUNK_SIZE,
  applyResults,
  chunkIds,
  emptyProgress,
  errorMessage,
  progressPercent,
  summaryText,
  type ChunkItemResult,
} from "./payslip-batch";

const r = (employeeId: string, status: ChunkItemResult["status"], reason?: string): ChunkItemResult => ({
  employeeId,
  name: `Emp ${employeeId}`,
  status,
  reason,
});

describe("chunkIds", () => {
  it("splits into chunks of the default size, keeping order", () => {
    const ids = Array.from({ length: 23 }, (_, i) => String(i));
    const chunks = chunkIds(ids);
    expect(chunks.map((c) => c.length)).toEqual([BATCH_CHUNK_SIZE, BATCH_CHUNK_SIZE, 3]);
    expect(chunks.flat()).toEqual(ids);
  });
  it("returns no chunks for no ids and one chunk when small", () => {
    expect(chunkIds([])).toEqual([]);
    expect(chunkIds(["a", "b"])).toEqual([["a", "b"]]);
  });
  it("rejects a bad size", () => {
    expect(() => chunkIds(["a"], 0)).toThrow();
    expect(() => chunkIds(["a"], 1.5)).toThrow();
  });
});

describe("applyResults", () => {
  it("tallies each status without mutating the previous progress", () => {
    const start = emptyProgress(5);
    const next = applyResults(start, [
      r("1", "generated"),
      r("2", "unchanged"),
      r("3", "skipped", "No base salary"),
      r("4", "failed", "Storage error"),
      r("5", "checked"),
    ]);
    expect(next).toMatchObject({ processed: 5, generated: 1, unchanged: 1, checked: 1 });
    expect(next.skipped.map((s) => s.reason)).toEqual(["No base salary"]);
    expect(next.failed.map((f) => f.employeeId)).toEqual(["4"]);
    expect(start.processed).toBe(0);
    expect(start.skipped).toHaveLength(0);
  });
  it("accumulates across chunks", () => {
    let p = emptyProgress(4);
    p = applyResults(p, [r("1", "generated"), r("2", "generated")]);
    p = applyResults(p, [r("3", "failed", "x"), r("4", "generated")]);
    expect(p.generated).toBe(3);
    expect(p.failed).toHaveLength(1);
    expect(p.processed).toBe(4);
  });
});

describe("progressPercent", () => {
  it("rounds down and caps at 100", () => {
    expect(progressPercent({ ...emptyProgress(3), processed: 1 })).toBe(33);
    expect(progressPercent({ ...emptyProgress(3), processed: 3 })).toBe(100);
    expect(progressPercent({ ...emptyProgress(3), processed: 9 })).toBe(100);
  });
  it("treats an empty run as complete", () => {
    expect(progressPercent(emptyProgress(0))).toBe(100);
  });
});

describe("summaryText", () => {
  it("describes a final run", () => {
    let p = emptyProgress(4);
    p = applyResults(p, [r("1", "generated"), r("2", "unchanged"), r("3", "skipped", "x"), r("4", "failed", "y")]);
    expect(summaryText(p, "final", false)).toBe("1 generated, 1 already up to date, 1 skipped, 1 failed.");
  });
  it("describes a provisional check and pluralises", () => {
    const one = applyResults(emptyProgress(1), [r("1", "checked")]);
    expect(summaryText(one, "provisional", false)).toBe("1 payslip checked.");
    const two = applyResults(emptyProgress(2), [r("1", "checked"), r("2", "checked")]);
    expect(summaryText(two, "provisional", false)).toBe("2 payslips checked.");
  });
  it("says how many were left when cancelled", () => {
    const p = applyResults(emptyProgress(10), [r("1", "generated"), r("2", "generated")]);
    expect(summaryText(p, "final", true)).toBe(
      "Stopped with 8 employees not processed. 2 generated, 0 already up to date.",
    );
  });
});

describe("errorMessage", () => {
  it("unwraps errors and strings, else falls back", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(42)).toBe("Unknown error");
    expect(errorMessage(undefined, "custom")).toBe("custom");
  });
});
