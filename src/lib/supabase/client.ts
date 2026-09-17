import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/types/database.types";

/**
 * Supabase client for use in Client Components.
 * Reads/writes the session via browser cookies (see middleware.ts for refresh).
 *
 * `auth.experimental.recoveryCodes: true` (Phase 15, FR-SEC-01) opts into
 * `supabase.auth.mfa.recoveryCodes.*` — still `@experimental` in
 * @supabase/supabase-js 2.116.0, disabled by default. Every recovery-code
 * call throws without this flag. Enroll/challenge/verify/unenroll for TOTP
 * itself need no flag; only the recoveryCodes namespace does.
 */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { experimental: { recoveryCodes: true } } },
  );
}
