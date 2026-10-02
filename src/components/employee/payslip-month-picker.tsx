"use client";

import { useRouter } from "next/navigation";

/**
 * Month selector for /me/payslip. This has to be a Client Component:
 * the page itself is a Server Component, and Next.js cannot serialize an
 * `onChange` handler across that boundary (it throws at render time,
 * which shows up in production as the generic "This page couldn't load").
 */
export function PayslipMonthPicker({ value }: { value: string }) {
  const router = useRouter();

  return (
    <input
      type="month"
      name="month"
      defaultValue={value}
      onChange={(e) => {
        if (e.target.value) router.push(`?month=${e.target.value}`);
      }}
      className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
    />
  );
}
