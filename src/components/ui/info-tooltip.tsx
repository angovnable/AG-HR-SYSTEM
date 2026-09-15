"use client";

import { useId } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Small "?" affordance for contextual help (SRS 4.1.2, Heuristic 10 — Help
 * and documentation). CSS-only show/hide via :hover and :focus-within, so
 * it works on hover for a mouse and on Tab+focus for a keyboard — no
 * click-to-toggle state needed, and nothing to close.
 */
export function InfoTooltip({ text, className }: { text: string; className?: string }) {
  const tooltipId = useId();

  return (
    <span className={cn("group relative inline-flex", className)}>
      <button
        type="button"
        aria-describedby={tooltipId}
        className="inline-flex items-center justify-center rounded-full text-muted transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
      >
        <Info size={14} />
        <span className="sr-only">More information</span>
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-56 -translate-x-1/2 rounded-lg bg-foreground px-3 py-2 text-xs leading-relaxed text-surface opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}
