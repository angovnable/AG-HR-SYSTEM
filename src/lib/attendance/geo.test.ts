import { describe, expect, it } from "vitest";
import { haversineMeters } from "./geo";

describe("haversineMeters", () => {
  it("is zero for identical points", () => {
    expect(haversineMeters(-1.286389, 36.817223, -1.286389, 36.817223)).toBe(0);
  });

  it("matches a known distance (Nairobi CBD to JKIA, ~12.8km) within a reasonable tolerance", () => {
    // Nairobi CBD
    const lat1 = -1.286389;
    const lon1 = 36.817223;
    // Jomo Kenyatta International Airport
    const lat2 = -1.319167;
    const lon2 = 36.927222;

    const distance = haversineMeters(lat1, lon1, lat2, lon2);
    expect(distance).toBeGreaterThan(11000);
    expect(distance).toBeLessThan(13000);
  });

  it("correctly resolves a small in-geofence distance (~50m)", () => {
    // Roughly 0.00045 degrees latitude ≈ 50m
    const distance = haversineMeters(-1.286389, 36.817223, -1.28684, 36.817223);
    expect(distance).toBeGreaterThan(40);
    expect(distance).toBeLessThan(60);
  });
});
