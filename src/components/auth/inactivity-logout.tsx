"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const ACTIVITY_EVENTS = ["mousedown", "keydown", "touchstart", "scroll"] as const;

/**
 * FR-AUTH-05: "session expiry after a configurable period of inactivity."
 * 30 minutes is a starting default for an HR/attendance tool — not a value
 * from the SRS, which leaves the exact number up to configuration. Wrap
 * both the Admin and Employee shells with this so it applies everywhere
 * a session is live.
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
