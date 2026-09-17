"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const ACTIVITY_EVENTS = ["mousedown", "keydown", "touchstart", "scroll"] as const;

/**
 * FR-AUTH-05: "session expiry after a configurable period of inactivity."
 * `timeoutMinutes` comes from organization_settings.inactivity_timeout_minutes
 * (Admin-configurable at /admin/settings as of Phase 15) — every
 * (admin)/(employee)/(super-admin) layout is a Server Component that
 * fetches it and passes the already-resolved number down through its
 * shell, so there's no client-side loading gap here. The `= 30` below is
 * only a defensive fallback if this is ever rendered without that prop —
 * it happens to match the column's own default, but that's a convenience,
 * not something this component depends on.
 */
export function InactivityLogout({
  timeoutMinutes = 30,
}: {
  timeoutMinutes?: number;
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    async function logout() {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.replace("/login?timeout=1");
    }

    function resetTimer() {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(logout, timeoutMinutes * 60 * 1000);
    }

    resetTimer();
    ACTIVITY_EVENTS.forEach((event) =>
      window.addEventListener(event, resetTimer, { passive: true }),
    );

    return () => {
      if (timer.current) clearTimeout(timer.current);
      ACTIVITY_EVENTS.forEach((event) =>
        window.removeEventListener(event, resetTimer),
      );
    };
  }, [timeoutMinutes, router]);

  return null;
}
