import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { Home, Clock, Wallet, CalendarDays, MessageSquare } from "lucide-react";

const COLOR_TOKENS: { name: string; varName: string; hex: string }[] = [
  { name: "Primary", varName: "--color-primary", hex: "#1F4E5F" },
  { name: "Background", varName: "--color-background", hex: "#F7F8FA" },
  { name: "Foreground", varName: "--color-foreground", hex: "#1A1F2B" },
  { name: "Status green", varName: "--color-status-green", hex: "#1E8E5A" },
  { name: "Status amber", varName: "--color-status-amber", hex: "#D9A404" },
  { name: "Status red", varName: "--color-status-red", hex: "#D64545" },
];

const ALL_STATUSES: Status[] = [
  "on_time",
  "late",
  "absent",
  "approved",
  "pending",
  "rejected",
];

export default function DesignSystemPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-10 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold">Design system — Phase 0</h1>
        <p className="mt-1 text-sm text-muted">
          SRS Section 4.1.1 tokens rendered as components, for review before
          Phase 1 feature work begins.
        </p>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">Color tokens</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {COLOR_TOKENS.map((t) => (
            <Card key={t.varName} className="space-y-2">
              <div
                className="h-12 w-full rounded-lg border border-border"
                style={{ background: `var(${t.varName})` }}
              />
              <p className="text-sm font-medium">{t.name}</p>
              <p className="text-xs text-muted">{t.hex}</p>
            </Card>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">
          Status badges
        </h2>
        <Card className="flex flex-wrap gap-2">
          {ALL_STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </Card>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">Buttons</h2>
        <Card className="flex flex-wrap items-center gap-3">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="lg">Large (Clock In)</Button>
          <Button loading>Saving</Button>
        </Card>
        <p className="mt-2 text-xs text-muted">
          Use the <code>loading</code> prop rather than swapping label text —
          it pairs a spinner with the label, disables the button, and sets{" "}
          <code>aria-busy</code> automatically.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">
          Motion &amp; focus (Phase 8)
        </h2>
        <Card className="space-y-3 text-sm text-muted">
          <p>
            Every interactive element has a visible{" "}
            <code>focus-visible</code> ring — tab to the buttons above to see
            it. This is a keyboard-accessibility requirement, not just a
            visual nicety: hover state alone is invisible to keyboard and
            switch-control users.
          </p>
          <p>
            Buttons give a subtle press response
            (<code>active:scale-[0.98]</code>) and status/message panels
            fade in (<code>.animate-fade-in-up</code>, see clock-in-widget)
            rather than appearing abruptly.
          </p>
          <p>
            All of the above collapses to an instant state change under the
            OS-level <code>prefers-reduced-motion</code> setting (handled
            globally in <code>globals.css</code>) — try it in your OS
            accessibility settings and reload. Nothing here relies on motion
            alone to convey information; loading states always keep their
            text label alongside the spinner.
          </p>
        </Card>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">
          Icons — Feather via lucide-react
        </h2>
        <Card className="flex gap-6 text-foreground">
          <Home size={22} />
          <Clock size={22} />
          <Wallet size={22} />
          <CalendarDays size={22} />
          <MessageSquare size={22} />
        </Card>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-muted">Shells</h2>
        <div className="flex flex-wrap gap-3">
          <a href="/admin" className="text-sm text-primary underline">
            View Admin shell (desktop-first) →
          </a>
          <a href="/me" className="text-sm text-primary underline">
            View Employee shell (mobile-first) →
          </a>
        </div>
      </section>
    </div>
  );
}
