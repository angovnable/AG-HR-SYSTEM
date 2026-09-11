"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  MapPin,
  Wallet,
  CalendarDays,
  MessageSquare,
  FileBarChart,
  Settings,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";
import { NotificationBell } from "@/components/notifications/notification-bell";
import type { Role } from "@/lib/types/enums";

const NAV_ITEMS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/employees", label: "Employees", icon: Users },
  { href: "/admin/locations", label: "Work Locations", icon: MapPin },
  { href: "/admin/payroll", label: "Payroll", icon: Wallet },
  { href: "/admin/leave", label: "Leave", icon: CalendarDays },
  { href: "/admin/messages", label: "Messages", icon: MessageSquare },
  { href: "/admin/reports", label: "Reports", icon: FileBarChart },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  org_admin: "Org Admin",
  hr_admin: "HR Administrator",
  employee: "Employee",
};

/**
 * Responsive Admin shell (SRS 4.1.3): persistent sidebar on desktop
 * (lg+), collapsible off-canvas drawer on mobile/tablet. Data-dense
 * content area scales its padding down on small screens. Nav items are
 * not yet role-filtered (Locations/Payroll/Leave/Reports pages don't
 * exist until their respective phases) — every admin-tier role sees the
 * same list for now; add filtering once HR Admin vs Org Admin's exact
 * permission split is confirmed (see actions.ts).
 */
export function AdminShell({
  children,
  role,
  profileId,
}: {
  children: React.ReactNode;
  role: Role;
  profileId: string;
}) {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);

  const nav = (
    <>
      <nav className="flex-1 space-y-1 p-3">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setNavOpen(false)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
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
      <div className="flex items-center justify-between border-t border-border p-4">
        <span className="text-xs text-muted">{ROLE_LABEL[role]}</span>
        <LogoutButton />
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen">
      <InactivityLogout />

      {/* Desktop sidebar — persistent, lg and up */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-border px-6">
          <span className="text-lg font-semibold text-primary">AG HR</span>
        </div>
        {nav}
      </aside>

      {/* Mobile/tablet drawer — off-canvas, toggled by the header button */}
      {navOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative flex h-full w-72 max-w-[80vw] flex-col border-r border-border bg-surface shadow-lg">
            <div className="flex h-16 items-center justify-between border-b border-border px-6">
              <span className="text-lg font-semibold text-primary">AG HR</span>
              <button
                type="button"
                onClick={() => setNavOpen(false)}
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-foreground/70 hover:bg-background"
              >
                <X size={20} />
              </button>
            </div>
            {nav}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile/tablet top bar */}
        <div className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label="Open menu"
            className="rounded-lg p-1.5 text-foreground/70 hover:bg-background"
          >
            <Menu size={22} />
          </button>
          <span className="text-base font-semibold text-primary">AG HR</span>
          <NotificationBell profileId={profileId} />
        </div>

        <main className="flex-1 bg-background">
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <div className="mb-6 hidden justify-end lg:flex">
              <NotificationBell profileId={profileId} />
            </div>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
