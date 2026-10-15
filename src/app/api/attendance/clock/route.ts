import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A plain Route Handler rather than a Server Action on purpose: the
 * offline queue (FR-ATT-08) needs to retry a failed attempt with a bare
 * fetch() once connectivity returns, which is simpler to reason about
 * against a stable JSON endpoint than against the Server Actions
 * machinery. All the actual business logic — geofence check, the
 * authoritative clock, on-time/late classification — lives in
 * record_clock_event_v2() in Postgres; this route does no more than
 * validate the request, call it and shape the response.
 *
 * Time accuracy (0032): `clientCapturedAt` is the phone's idea of when the
 * button was tapped. For a live tap the database IGNORES it and records its
 * own clock; it is kept only for audit. It is honoured (within strict bounds)
 * only when `queued` is true, i.e. the tap sat in the offline queue.
 * `attemptId` makes a retry of the same tap idempotent.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, reason: "invalid_request" }, { status: 400 });
  }

  const { eventType, clientCapturedAt, latitude, longitude, accuracyMeters, attemptId, queued } =
    (body ?? {}) as {
      eventType?: "clock_in" | "clock_out";
      clientCapturedAt?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number | null;
      attemptId?: string;
      queued?: boolean;
    };

  if (
    (eventType !== "clock_in" && eventType !== "clock_out") ||
    typeof clientCapturedAt !== "string" ||
    Number.isNaN(Date.parse(clientCapturedAt)) ||
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    typeof accuracyMeters !== "number" ||
    (attemptId !== undefined && !UUID.test(attemptId))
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

  const { data, error } = await supabase.rpc("record_clock_event_v2", {
    p_event_type: eventType,
    p_device_captured_at: clientCapturedAt,
    p_latitude: latitude,
    p_longitude: longitude,
    p_accuracy_meters: accuracyMeters,
    p_attempt_id: attemptId,
    p_queued: queued === true,
  });

  if (error) {
    return NextResponse.json(
      { success: false, reason: "server_error", message: error.message },
      { status: 500 },
    );
  }

  return NextResponse.json(data);
}
