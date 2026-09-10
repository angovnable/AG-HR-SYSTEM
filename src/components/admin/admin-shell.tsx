"use client";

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
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";
import { NotificationBell } from "@/components/notifications/notification-bell";
import type { Role } from "@/lib/types/database.types";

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
 * Desktop-first Admin shell (SRS 4.1.3): persistent sidebar, data-dense
 * content area. Nav items are not yet role-filtered (Locations/Payroll/
 * Leave/Reports pages don't exist until their respective phases) — every
 * admin-tier role sees the same list for now; add filtering once HR Admin
 * vs Org Admin's exact permission split is confirmed (see actions.ts).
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

  return (
    <div className="flex min-h-screen">
      <InactivityLogout />
      <aside className="flex w-64 flex-col border-r border-border bg-surface">
        <div className="flex h-16 items-center border-b border-border px-6">
          <span className="text-lg font-semibold text-primary">AG HR</span>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active =
              pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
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
      </aside>
      <main className="flex-1 bg-background">
        <div className="mx-auto max-w-6xl px-8 py-8">
          <div className="mb-6 flex justify-end">
            <NotificationBell profileId={profileId} />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
