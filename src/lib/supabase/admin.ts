import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";

/**
 * Service-role client — bypasses RLS entirely. Only ever import this from
 * a "use server" file (server actions / route handlers), never from
 * anything that could end up in a client bundle. The `server-only` import
 * above makes any accidental client-side import a build-time error.
 *
 * Used for exactly two things in Phase 1:
 *   1. Creating an auth.users row (Admin API — the anon key cannot do this)
 *   2. The immediately-following profiles insert, in the same request, so
 *      the two writes succeed or fail together in application logic.
 * Every other read/write in the app should go through the normal
 * server/browser clients so RLS stays the real access-control boundary.
 */
export function createAdminClient() {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}
