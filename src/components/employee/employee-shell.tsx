"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Clock,
  Wallet,
  CalendarDays,
  MessageSquare,
  FileText,
  Target,
  GraduationCap,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";
import { NotificationBell } from "@/components/notifications/notification-bell";

const NAV_ITEMS = [
  { href: "/me", label: "Home", icon: Home },
  { href: "/me/attendance", label: "Attendance", icon: Clock },
  { href: "/me/payslip", label: "Payslip", icon: Wallet },
  { href: "/me/leave", label: "Leave", icon: CalendarDays },
  { href: "/me/documents", label: "Documents", icon: FileText },
  { href: "/me/performance", label: "Performance", icon: Target },
  { href: "/me/training", label: "Training", icon: GraduationCap },
  { href: "/me/messages", label: "Messages", icon: MessageSquare },
  { href: "/me/profile", label: "Profile", icon: User },
];

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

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

  return (
    <div className="flex min-h-screen flex-col bg-background md:flex-row">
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

        <main className="flex-1 overflow-y-auto px-4 py-4 pb-20 md:px-6 md:py-6 md:pb-6">
          <div className="mx-auto w-full max-w-md md:max-w-3xl lg:max-w-5xl">{children}</div>
        </main>
      </div>

      {/* Bottom tab bar — phone only */}
      <nav
        aria-label="Employee navigation"
        className="fixed inset-x-0 bottom-0 border-t border-border bg-surface md:hidden"
      >
        <div className="mx-auto flex max-w-md items-stretch justify-between px-2">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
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
        </div>
      </nav>
    </div>
  );
}
