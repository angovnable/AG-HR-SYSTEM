const EARTH_RADIUS_METERS = 6371000;

/**
 * Great-circle distance between two lat/lng points, in meters.
 * Mirrors public.haversine_meters() in 0003_attendance.sql — kept as a
 * separate implementation, not shared code, since one runs in Postgres
 * and the other in the browser/Node. Used here only for instant client-
 * side feedback ("you're 340m away") before the round trip to
 * record_clock_event(), which is what actually decides pass/fail.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}
