"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

/** How long amounts stay revealed before they hide again by themselves. */
export const AUTO_HIDE_MS = 30_000;
/** What a hidden amount looks like. Fixed width, so it leaks nothing about the size of the figure. */
export const MASK = "KES ••••••";

type Value = { enabled: boolean; revealed: boolean; toggle: () => void };

// Outside a provider (e.g. the admin's view of an employee's payslip) amounts are
// simply shown and no toggle is offered.
const SalaryVisibilityContext = createContext<Value>({ enabled: false, revealed: true, toggle: () => {} });

/**
 * Salary privacy for the employee portal. Pay figures start HIDDEN every time the
 * app opens and are shown only after the employee taps the eye button. They hide
 * again after AUTO_HIDE_MS, and immediately when the app is switched away from
 * (tab hidden / phone locked). The state lives in this provider, in memory only —
 * never in storage — so a reload always starts hidden.
 *
 * This is a privacy convenience against shoulder-surfing, not an access control:
 * the figures are still part of the page the employee is entitled to see.
 */
export function SalaryVisibilityProvider({ children }: { children: React.ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const toggle = useCallback(() => setRevealed((r) => !r), []);

  useEffect(() => {
    clearTimer();
    if (revealed) timer.current = setTimeout(() => setRevealed(false), AUTO_HIDE_MS);
    return clearTimer;
  }, [revealed]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) setRevealed(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const value = useMemo(() => ({ enabled: true, revealed, toggle }), [revealed, toggle]);
  return <SalaryVisibilityContext.Provider value={value}>{children}</SalaryVisibilityContext.Provider>;
}

export function useSalaryVisibility(): Value {
  return useContext(SalaryVisibilityContext);
}

/** A money figure, already formatted ("KES 1,200"), shown or masked. Usable from server components. */
export function Amount({ value, className }: { value: string; className?: string }) {
  const { revealed } = useSalaryVisibility();
  if (revealed) return <span className={className}>{value}</span>;
  return (
    <span className={className}>
      <span aria-hidden>{MASK}</span>
      <span className="sr-only">Amount hidden</span>
    </span>
  );
}

/** Eye button. Renders nothing where hiding is not enabled. */
export function SalaryToggle({ className }: { className?: string }) {
  const { enabled, revealed, toggle } = useSalaryVisibility();
  if (!enabled) return null;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={revealed}
      aria-label={revealed ? "Hide pay amounts" : "Show pay amounts"}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-primary hover:bg-primary/10",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        className,
      )}
    >
      {revealed ? <EyeOff size={16} strokeWidth={2} /> : <Eye size={16} strokeWidth={2} />}
      {revealed ? "Hide" : "Show"}
    </button>
  );
}
