/**
 * Shown instantly by loading.tsx while a route's server data is fetched,
 * so a tap on a nav item gives immediate feedback instead of a frozen
 * screen (SRS 4.1.2, Heuristic 1 — visibility of system status).
 */
export function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-6 w-40 rounded bg-border" />
      <div className="h-28 rounded-xl bg-border/70" />
      <div className="h-16 rounded-xl bg-border/70" />
      <div className="h-16 rounded-xl bg-border/70" />
    </div>
  );
}
