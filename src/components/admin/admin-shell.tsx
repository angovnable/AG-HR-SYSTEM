"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Building2,
  MapPin,
  Wallet,
  CalendarDays,
  CalendarOff,
  Clock,
  Moon,
  MessageSquare,
  FileBarChart,
  FileText,
  Target,
  Briefcase,
  ListChecks,
  GraduationCap,
  ShieldAlert,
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
  { href: "/admin/departments", label: "Departments", icon: Building2 },
  { href: "/admin/locations", label: "Work Locations", icon: MapPin },
  { href: "/admin/payroll", label: "Payroll", icon: Wallet },
  { href: "/admin/leave", label: "Leave", icon: CalendarDays },
  { href: "/admin/closures", label: "Closures", icon: CalendarOff },
  { href: "/admin/overtime", label: "Overtime", icon: Clock },
  { href: "/admin/night-shifts", label: "Night shifts", icon: Moon },
  { href: "/admin/documents", label: "Documents", icon: FileText },
  { href: "/admin/performance", label: "Performance", icon: Target },
  { href: "/admin/recruitment", label: "Recruitment", icon: Briefcase },
  { href: "/admin/onboarding", label: "Onboarding", icon: ListChecks },
  { href: "/admin/training", label: "Training", icon: GraduationCap },
  { href: "/admin/disciplinary", label: "Disciplinary", icon: ShieldAlert },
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

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

/**
 * Admin shell (SRS 4.1.3): data-dense, desktop-first content area, but the
 * nav itself is responsive — a persistent sidebar at lg+ and an off-canvas
 * drawer below that, so the Admin portal is usable on a phone or tablet
 * rather than only ever a full desktop viewport.
 *
 * IMPORTANT: NotificationBell is mounted exactly ONCE below, in a header row
 * that always renders. Only the hamburger button and the "AG HR" wordmark
 * are hidden at lg+ via Tailwind classes — the row itself, and the single
 * NotificationBell inside it, stay mounted at every breakpoint. Do not split
 * this into separate "mobile" and "desktop" blocks that each render their
 * own <NotificationBell />: Tailwind's hidden/lg:flex only toggles CSS
 * display, so both would still mount, opening two Supabase Realtime
 * subscriptions on the same `notifications:${profileId}` channel and
 * breaking the /admin page load.
 */
export function AdminShell({
  children,
  role,
  profileId,
  inactivityTimeoutMinutes,
}: {
  children: React.ReactNode;
  role: Role;
  profileId: string;
  /** FR-AUTH-05 (Phase 15) — from organization_settings, read in (admin)/layout.tsx. */
  inactivityTimeoutMinutes: number;
}) {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);

  // Close the drawer on Escape while it's open.
  useEffect(() => {
    if (!navOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setNavOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpen]);

  const nav = (
    <nav aria-label="Admin navigation" className="flex-1 space-y-1 p-3">
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={() => setNavOpen(false)}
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
  );

  return (
    <div className="flex min-h-screen">
      <InactivityLogout timeoutMinutes={inactivityTimeoutMinutes} />

      {/* Backdrop — mobile/tablet only, shown while the drawer is open */}
      {navOpen && (
        <div
          className="fixed inset-0 z-30 bg-foreground/40 lg:hidden"
          onClick={() => setNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        id="admin-sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-border bg-surface transition-transform duration-200 ease-out",
          "lg:static lg:translate-x-0",
          navOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-6">
          <span className="text-lg font-semibold text-primary">AG HR</span>
          <button
            type="button"
            onClick={() => setNavOpen(false)}
            className={cn("rounded-lg p-1.5 text-muted hover:bg-background lg:hidden", FOCUS_RING)}
            aria-label="Close navigation"
          >
            <X size={20} />
          </button>
        </div>
        {nav}
        <div className="flex items-center justify-between border-t border-border p-4">
          <span className="text-xs text-muted">{ROLE_LABEL[role]}</span>
          <LogoutButton />
        </div>
      </aside>

      <div className="flex min-h-screen flex-1 flex-col bg-background">
        {/*
          Single header row for every breakpoint. Only the hamburger button
          and the "AG HR" wordmark are hidden at lg+ (where the sidebar is
          persistent) — the row itself and the NotificationBell inside it
          always render, so there is exactly one NotificationBell instance
          mounted per page load. See the component doc-comment above.
        */}
        <div className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:h-auto lg:border-none lg:bg-transparent lg:px-8 lg:pt-6">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            className={cn("rounded-lg p-1.5 text-foreground hover:bg-background lg:hidden", FOCUS_RING)}
            aria-label="Open navigation"
            aria-expanded={navOpen}
            aria-controls="admin-sidebar"
          >
            <Menu size={22} />
          </button>
          <span className="text-base font-semibold text-primary lg:hidden">AG HR</span>
          <div className="lg:ml-auto">
            <NotificationBell profileId={profileId} />
          </div>
        </div>

        <main className="flex-1">
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
