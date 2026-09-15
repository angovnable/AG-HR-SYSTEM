"use client";

/**
 * Auto-submitting `<input type="month">` used by the payslip page.
 *
 * This has to be a Client Component. The previous version lived inline
 * inside the (Server Component) payslip page with
 * `onChange={(e) => e.target.form?.requestSubmit()}` attached directly to
 * a native `<input>` — Next.js's App Router cannot serialize a function
 * passed as a prop from a Server Component to a DOM element, so every
 * render of that page threw ("Event handlers cannot be passed to Client
 * Component props") and the whole route 500'd. Isolating just the
 * interactive bit here keeps the payslip page itself a Server Component
 * while giving the input a real, client-side onChange handler.
 */
export function MonthPickerForm({ month }: { month: string }) {
  return (
    <form method="get">
      <input
        type="month"
        name="month"
        defaultValue={month}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
      />
    </form>
  );
}
