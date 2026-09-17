import { describe, expect, it } from "vitest";
import { formatBackupCode } from "./backup-codes";

describe("formatBackupCode", () => {
  it("groups a 16-character code into blocks of 4", () => {
    expect(formatBackupCode("k4m9x7qp2ab8ht3z")).toBe("k4m9-x7qp-2ab8-ht3z");
  });

  it("returns the code unchanged if it's empty", () => {
    expect(formatBackupCode("")).toBe("");
  });
});
