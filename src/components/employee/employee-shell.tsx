"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Clock, Wallet, CalendarDays, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";
import { NotificationBell } from "@/components/notifications/notification-bell";

const NAV_ITEMS = [
  { href: "/me", label: "Home", icon: Home },
  { href: "/me/attendance", label: "Attendance", icon: Clock },
  { href: "/me/payslip", label: "Payslip", icon: Wallet },
  { href: "/me/leave", label: "Leave", icon: CalendarDays },
  { href: "/me/messages", label: "Messages", icon: MessageSquare },
];

/**
 * Mobile-first Employee shell (SRS 4.1.3): single-column, card-based,
 * bottom tab bar within thumb reach, installable as a PWA (manifest wired
 * up in Phase 2 alongside the offline clock-in queue). On tablet/desktop
 * the content column widens (rather than staying phone-width in a sea of
 * empty space) and the bottom tab bar grows taller and centers itself
 * over the same width so it still lines up with the content above it.
 */
export function EmployeeShell({
  children,
  profileId,
}: {
  children: React.ReactNode;
  profileId: string;
}) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <InactivityLogout />
      <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 sm:px-6">
        <span className="text-base font-semibold text-primary">AG HR</span>
        <div className="flex items-center gap-1">
          <NotificationBell profileId={profileId} />
          <LogoutButton />
        </div>
      </header>
      <main className="flex-1 overflow-y-auto px-4 py-4 pb-20 sm:px-6 md:pb-24">
        <div className="mx-auto max-w-md md:max-w-2xl lg:max-w-3xl">
          {children}
        </div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-border bg-surface">
        <div className="mx-auto flex max-w-md items-stretch justify-between px-2 md:max-w-2xl md:px-6 lg:max-w-3xl">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium md:flex-row md:justify-center md:gap-2 md:py-3 md:text-sm",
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
