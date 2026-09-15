"use client";

import { useRouter, usePathname } from "next/navigation";

/**
 * Month picker for the payslip page. This has to be a Client Component:
 * the page itself (page.tsx) is a Server Component, and native elements
 * rendered by a Server Component cannot carry event handlers (onChange,
 * onClick, etc.) — Next.js throws "Event handlers cannot be passed to
 * Client Component props" the moment it tries to render one, which was
 * crashing /me/payslip on every load. Isolating just the interactive
 * input here keeps the rest of the page server-rendered.
 */
export function PayslipMonthFilter({ month }: { month: string }) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <input
      type="month"
      name="month"
      defaultValue={month}
      onChange={(e) => router.push(`${pathname}?month=${e.target.value}`)}
      className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
    />
  );
}