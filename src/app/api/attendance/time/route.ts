import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * The database's clock, for the clock-in widget. record_clock_event_v2()
 * stamps events with this same clock, so showing it (and measuring how far the
 * phone's clock is from it) lets an employee see the time that will be
 * recorded. Signed-in users only; never cacheable.
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ reason: "not_authenticated" }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("server_time");
  if (error || !data) {
    return NextResponse.json({ reason: "server_error" }, { status: 500 });
  }

  return NextResponse.json(
    { serverTime: new Date(data).getTime() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
