import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/types/database.types";

/**
 * Supabase client for use in Server Components, Server Actions, and Route
 * Handlers. Must be created fresh per request (cookies() is request-scoped).
 *
 * NOTE: RLS is the real access-control boundary — this client is created
 * with the anon key and the caller's session, so every query still passes
 * through the organization_id + role policies defined in supabase/migrations.
 * Never use the service_role key here.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component with no write access — safe to
            // ignore as long as middleware.ts is refreshing the session.
          }
        },
      },
    },
  );
}
