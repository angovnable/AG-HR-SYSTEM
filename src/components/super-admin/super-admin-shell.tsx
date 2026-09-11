"use client";

import Link from "next/link";
import { Building2 } from "lucide-react";
import { LogoutButton } from "@/components/auth/logout-button";
import { InactivityLogout } from "@/components/auth/inactivity-logout";

export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <InactivityLogout />
      <header className="flex h-16 items-center justify-between border-b border-border bg-surface px-4 sm:px-8">
        <Link
          href="/super-admin"
          className="flex items-center gap-2 text-base font-semibold text-primary sm:text-lg"
        >
          <Building2 size={20} />
          <span className="hidden sm:inline">AG HR — Platform</span>
          <span className="sm:hidden">AG HR</span>
        </Link>
        <LogoutButton />
      </header>
      <main className="flex-1 bg-background">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
