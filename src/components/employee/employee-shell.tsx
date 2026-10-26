"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Clock,
  Moon,
  Wallet,
  CalendarDays,
  MessageSquare,
  FileText,
  Target,
  GraduationCap,
  User,
  MoreHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { SalaryVisibilityProvider } from "@/components/employee/salary-visibility";

const NAV_ITEMS = [
  { href: "/me", label: "Home", icon: Home },
  { href: "/me/attendance", label: "Attendance", icon: Clock },
  { href: "/me/payslip", label: "Payslip", icon: Wallet },
  { href: "/me/leave", label: "Leave", icon: CalendarDays },
  { href: "/me/night-shifts", label: "Night shifts", icon: Moon },
  { href: "/me/documents", label: "Documents", icon: FileText },
  { href: "/me/performance", label: "Performance", icon: Target },
  { href: "/me/training", label: "Training", icon: GraduationCap },
  { href: "/me/messages", label: "Messages", icon: MessageSquare },
  { href: "/me/profile", label: "Profile", icon: User },
];

// The phone-width bottom tab bar only has room for a handful of thumb-reach
// targets. Keep the top 4 most-used destinations there and tuck the rest
// behind a "More" sheet so labels never get squeezed/overlapped.
const PRIMARY_COUNT = 4;
const PRIMARY_NAV_ITEMS = NAV_ITEMS.slice(0, PRIMARY_COUNT);
const MORE_NAV_ITEMS = NAV_ITEMS.slice(PRIMARY_COUNT);

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

/**
 * Employee shell (SRS 4.1.3): mobile-first, card-based, bottom tab bar
 * within thumb reach on a phone. At md+ (tablet/desktop) the bottom tab bar
 * is replaced by a left nav rail and the content column widens, so the
 * portal isn't stuck at a fixed 448px on larger screens.
 */
export function EmployeeShell({
  children,
  profileId,
  inactivityTimeoutMinutes,
}: {
  children: React.ReactNode;
  profileId: string;
  /** FR-AUTH-05 (Phase 15) — from organization_settings, read in (employee)/layout.tsx. */
  inactivityTimeoutMinutes: number;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  // Close the sheet whenever the route changes (e.g. tapping a primary tab
  // while the sheet is open). Adjusted during render, per React's guidance,
  // rather than in an effect, to avoid an extra cascading render.
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setMoreOpen(false);
  }

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const moreActive = MORE_NAV_ITEMS.some((item) => isActive(item.href));

  return (
    <SalaryVisibilityProvider>
    {/* min-h-dvh, not min-h-screen: iOS Safari's 100vh includes the area behind
        its collapsing toolbar, which pushed the bottom tab bar off-screen. The
        left/right padding clears the notch in landscape. */}
    <div className="flex min-h-dvh flex-col bg-background pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:flex-row">
      <InactivityLogout timeoutMinutes={inactivityTimeoutMinutes} />

      {/* Nav rail — tablet/desktop only */}
      <aside className="hidden w-56 flex-col border-r border-border bg-surface md:flex">
        <div className="flex h-16 items-center border-b border-border px-6">
          <span className="text-lg font-semibold text-primary">AG HR</span>
        </div>
        <nav aria-label="Employee navigation" className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  FOCUS_RING,
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground/80 hover:bg-background",
                )}
              >
                <Icon size={18} strokeWidth={2} />
                {label}
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="flex flex-1 flex-col">
        {/* Top header — always present; carries branding on mobile, just
            actions on tablet/desktop where the rail already shows the brand. */}
        <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 md:px-6">
          <span className="text-base font-semibold text-primary md:hidden">AG HR</span>
          <span className="hidden text-sm text-muted md:block">
            {NAV_ITEMS.find(
              (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
            )?.label ?? "Home"}
          </span>
          <div className="flex items-center gap-1">
            <NotificationBell profileId={profileId} />
            <LogoutButton />
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-4 pb-[calc(5rem+env(safe-area-inset-bottom))] md:px-6 md:py-6 md:pb-6">
          <div className="mx-auto w-full max-w-md md:max-w-3xl lg:max-w-5xl">{children}</div>
        </main>
      </div>

      {/* "More" sheet — phone only, holds nav items that don't fit in the
          bottom tab bar. Sits above the tab bar and dims the page behind it. */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setMoreOpen(false)}
          />
          <div className="absolute inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] rounded-t-2xl border-t border-border bg-surface p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold text-foreground">More</span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMoreOpen(false)}
                className={cn("rounded-full p-1 text-muted hover:bg-background", FOCUS_RING)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {MORE_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      "flex flex-col items-center gap-1.5 rounded-xl border border-border px-2 py-3 text-xs font-medium",
                      FOCUS_RING,
                      active
                        ? "border-primary bg-primary/5 text-primary"
                        : "text-foreground/80 hover:bg-background",
                    )}
                  >
                    <Icon size={20} strokeWidth={2} />
                    <span className="text-center leading-tight">{label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom tab bar — phone only. Capped at 4 primary destinations plus
          "More" so labels always have room and never overlap. */}
      <nav
        aria-label="Employee navigation"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:hidden"
      >
        <div className="mx-auto flex max-w-md items-stretch justify-between px-2">
          {PRIMARY_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium",
                  FOCUS_RING,
                  active ? "text-primary" : "text-muted",
                )}
              >
                <Icon size={20} strokeWidth={2} />
                {label}
              </Link>
            );
          })}
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-label="More navigation options"
            onClick={() => setMoreOpen((open) => !open)}
            className={cn(
              "flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium",
              FOCUS_RING,
              moreOpen || moreActive ? "text-primary" : "text-muted",
            )}
          >
            <MoreHorizontal size={20} strokeWidth={2} />
            More
          </button>
        </div>
      </nav>
    </div>
    </SalaryVisibilityProvider>
  );
}
