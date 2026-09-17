import { describe, expect, it } from "vitest";
import { mfaGateStatus } from "./mfa";

describe("mfaGateStatus", () => {
  it("requires enrollment when there is no verified factor", () => {
    expect(mfaGateStatus({ currentLevel: "aal1", nextLevel: "aal1" })).toBe(
      "needs_enrollment",
    );
  });

  it("requires a challenge when a factor is verified but this session hasn't stepped up", () => {
    expect(mfaGateStatus({ currentLevel: "aal1", nextLevel: "aal2" })).toBe(
      "needs_challenge",
    );
  });

  it("is ok once the session is already at aal2", () => {
    expect(mfaGateStatus({ currentLevel: "aal2", nextLevel: "aal2" })).toBe("ok");
  });

  it("fails open when the assurance-level lookup is unavailable", () => {
    expect(mfaGateStatus(null)).toBe("ok");
  });
});
