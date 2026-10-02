"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isPayEvent } from "@/lib/notifications/pay-events";

/**
 * Renders nothing. Listens for the employee's own pay-event notifications
 * (same Realtime table the bell uses) and re-renders the page's server
 * components, so month-to-date figures update without a manual refresh.
 * Bursts (e.g. several bonuses awarded at once) collapse into one refresh.
 */
export function PayEventRefresh({ profileId }: { profileId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const channel = supabase
      .channel(`pay-events:${profileId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `profile_id=eq.${profileId}` },
        (payload) => {
          const type = (payload.new as { type?: string }).type;
          if (!type || !isPayEvent(type)) return;
          clearTimeout(timer);
          timer = setTimeout(() => router.refresh(), 300);
        },
      )
      .subscribe();

    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [profileId, router]);

  return null;
}
