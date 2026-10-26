import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

type Variant = "primary" | "secondary" | "danger" | "ghost";
type Size = "md" | "lg";

const VARIANT_CLASSES: Record<Variant, string> = {
  primary:
    "bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover hover:shadow disabled:bg-primary/50 disabled:shadow-none",
  secondary:
    "bg-secondary text-secondary-foreground border border-border hover:bg-secondary-hover disabled:opacity-50",
  danger:
    "bg-status-red text-white shadow-sm hover:bg-status-red/90 hover:shadow disabled:bg-status-red/50 disabled:shadow-none",
  ghost:
    "text-foreground hover:bg-background disabled:opacity-50",
};

const SIZE_CLASSES: Record<Size, string> = {
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base", // used for large primary actions on Employee mobile UI (e.g. Clock In)
};

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: Variant;
    size?: Size;
    /** Shows a spinner and disables the button, but keeps its label text
     *  visible alongside it — the loading state is never conveyed by the
     *  spinner alone. Prefer this over manually swapping label text
     *  ("Saving…") for anything that also needs the press/disabled
     *  affordance to stay consistent with the rest of the app. */
    loading?: boolean;
  }
>(({ className, variant = "primary", size = "md", loading = false, disabled, children, ...props }, ref) => {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition motion-safe:active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
        FOCUS_RING,
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
});
Button.displayName = "Button";
