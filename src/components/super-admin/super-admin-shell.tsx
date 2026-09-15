"use client";

import Link from "next/link";
import { Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <InactivityLogout />
      <header className="flex h-16 items-center justify-between border-b border-border bg-surface px-4 sm:px-6 lg:px-8">
        <Link
          href="/super-admin"
          className={cn(
            "flex items-center gap-2 truncate text-base font-semibold text-primary sm:text-lg",
            FOCUS_RING,
          )}
        >
          <Building2 size={20} className="shrink-0" />
          <span className="truncate">AG HR — Platform</span>
        </Link>
        <LogoutButton />
      </header>
      <main className="flex-1 bg-background">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">{children}</div>
      </main>
    </div>
  );
}
