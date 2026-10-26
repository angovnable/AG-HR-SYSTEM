"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { readQueue } from "@/lib/attendance/offline-queue";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Log out, behind a confirmation. Tapping "Log out" next to the notification
 * bell is easy to do by accident on a phone, so it asks first: "You're about to
 * log out." Nothing is signed out until the person confirms.
 *
 * If clock-in/out taps made while offline are still waiting to sync (FR-ATT-08),
 * the dialog says so. They are kept on the device and sent once the person is
 * online and signed in again, so this is information, not a blocker.
 */
export function LogoutButton({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pending, setPending] = useState(0);
  const cancelRef = useRef<HTMLButtonElement>(null);

  function openDialog() {
    setPending(readQueue().length);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !signingOut) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, signingOut]);

  async function handleLogout() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className={cn(
          "flex items-center gap-2 text-sm font-medium text-muted hover:text-foreground",
          className,
        )}
      >
        <LogOut size={16} />
        Log out
      </button>

      {open &&
        createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-foreground/40"
            onClick={() => !signingOut && setOpen(false)}
            aria-hidden
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-title"
            aria-describedby="logout-description"
            className="relative w-full max-w-sm rounded-xl border border-border bg-surface p-5 shadow-lg"
          >
            <h2 id="logout-title" className="text-base font-semibold">
              You&apos;re about to log out
            </h2>
            <p id="logout-description" className="mt-1 text-sm text-muted">
              Are you sure you want to log out? You&apos;ll need to sign in again to get back in.
            </p>
            {pending > 0 && (
              <p className="mt-3 rounded-lg bg-status-amber-bg px-3 py-2 text-xs text-foreground">
                {pending === 1
                  ? "1 clock-in/out you made offline hasn't synced yet."
                  : `${pending} clock-ins/outs you made offline haven't synced yet.`}{" "}
                It stays on this phone and is sent when you&apos;re online and signed in again.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Button
                ref={cancelRef}
                type="button"
                variant="secondary"
                disabled={signingOut}
                onClick={() => setOpen(false)}
              >
                Stay signed in
              </Button>
              <Button type="button" loading={signingOut} onClick={handleLogout}>
                Log out
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
