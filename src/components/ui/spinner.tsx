import { cn } from "@/lib/utils";

/**
 * Paired with a text label wherever it's used (e.g. Button's `loading`
 * state) so the loading state is never conveyed by motion alone — under
 * prefers-reduced-motion the spin stops (see globals.css) but the label
 * still says what's happening.
 */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cn("h-4 w-4 animate-spin motion-reduce:animate-none", className)}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-90"
        fill="currentColor"
        d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4Z"
      />
    </svg>
  );
}
