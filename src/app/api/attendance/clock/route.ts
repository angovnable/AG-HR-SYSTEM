import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * A plain Route Handler rather than a Server Action on purpose: the
 * offline queue (FR-ATT-08) needs to retry a failed attempt with a bare
 * fetch() once connectivity returns, which is simpler to reason about
 * against a stable JSON endpoint than against the Server Actions
 * machinery. All the actual business logic — geofence check,
 * on-time/late classification — lives in record_clock_event() in
 * Postgres; this route does no more than call it and shape the response.
 */
export async function POST(request: Request) {
  const body = await request.json();
  const { eventType, clientCapturedAt, latitude, longitude, accuracyMeters } =
    body as {
      eventType: "clock_in" | "clock_out";
      clientCapturedAt: string;
      latitude: number;
      longitude: number;
      accuracyMeters: number | null;
    };

  if (
    !eventType ||
    !clientCapturedAt ||
    latitude == null ||
    longitude == null ||
    accuracyMeters == null
  ) {
    return NextResponse.json(
      { success: false, reason: "invalid_request" },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { success: false, reason: "not_authenticated" },
      { status: 401 },
    );
  }

  const { data, error } = await supabase.rpc("record_clock_event", {
    p_event_type: eventType,
    p_client_captured_at: clientCapturedAt,
    p_latitude: latitude,
    p_longitude: longitude,
    p_accuracy_meters: accuracyMeters,
  });

  if (error) {
    return NextResponse.json(
      { success: false, reason: "server_error", message: error.message },
      { status: 500 },
    );
  }

  return NextResponse.json(data);
}
