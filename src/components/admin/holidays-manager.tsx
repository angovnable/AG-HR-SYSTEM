"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { addPublicHolidays, createPublicHoliday, deletePublicHoliday } from "@/lib/reports/actions";
import { KENYA_SUGGESTION_NOTES, suggestedKenyanHolidays } from "@/lib/closures/kenya-holidays";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function HolidaysManager({
  holidays,
  currentYear,
}: {
  holidays: { id: string; name: string; holiday_date: string }[];
  /** Nairobi calendar year; the suggestion list offers this year and the next. */
  currentYear: number;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Phase 29: "suggested Kenyan public holidays" — reviewed and confirmed by the admin, never added silently.
  const [suggestYear, setSuggestYear] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [suggestMessage, setSuggestMessage] = useState<string | null>(null);

  const recorded = new Set(holidays.map((h) => h.holiday_date));
  const suggestions = suggestYear === null ? [] : suggestedKenyanHolidays(suggestYear).filter((h) => !recorded.has(h.date));

  function openSuggestions(year: number) {
    setSuggestMessage(null);
    setSuggestYear(year);
    setPicked(new Set(suggestedKenyanHolidays(year).filter((h) => !recorded.has(h.date)).map((h) => h.date)));
  }

  function togglePick(date: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  async function addPicked() {
    setSuggestMessage(null);
    setAdding(true);
    const result = await addPublicHolidays(suggestions.filter((h) => picked.has(h.date)));
    setAdding(false);
    if (!result.ok) {
      setSuggestMessage(result.error);
      return;
    }
    setSuggestYear(null);
    setSuggestMessage(`Added ${result.added} holiday${result.added === 1 ? "" : "s"}.`);
    router.refresh();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createPublicHoliday({ name, date });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName("");
    setDate("");
    router.refresh();
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    await deletePublicHoliday(id);
    setDeletingId(null);
    router.refresh();
  }

  const sorted = [...holidays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-medium">Public holidays &amp; rest days</p>
        <p className="text-xs text-muted">
          Excluded from lateness and absence calculations at day-close.
        </p>
      </div>
      <div className="space-y-1">
        {sorted.map((h) => (
          <div key={h.id} className="flex items-center justify-between text-sm">
            <span>{h.name}</span>
            <div className="flex items-center gap-3">
              <span className="text-muted">
                {new Date(h.holiday_date + "T00:00:00Z").toLocaleDateString(undefined, {
                  timeZone: "UTC",
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </span>
              <button
                type="button"
                onClick={() => handleDelete(h.id)}
                disabled={deletingId === h.id}
                className="text-muted hover:text-status-red disabled:opacity-50"
                aria-label={`Remove ${h.name}`}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {sorted.length === 0 && <p className="text-sm text-muted">No holidays configured yet.</p>}
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-xs text-muted">
          Company closures charge only working days that are <em>not</em> public holidays, so keep this list complete.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {[currentYear, currentYear + 1].map((y) => (
            <Button key={y} type="button" variant="secondary" onClick={() => openSuggestions(y)}>
              Suggest Kenyan holidays for {y}
            </Button>
          ))}
        </div>
        {suggestMessage && <p className="text-xs text-muted">{suggestMessage}</p>}
        {suggestYear !== null && (
          <div className="space-y-2 rounded-lg border border-border bg-background p-3">
            <p className="text-sm font-medium">Suggested for {suggestYear}: review, untick any you don&apos;t want</p>
            {suggestions.length === 0 ? (
              <p className="text-xs text-muted">Every suggested date is already in your list.</p>
            ) : (
              <div className="space-y-1">
                {suggestions.map((h) => (
                  <label key={h.date} className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" checked={picked.has(h.date)} onChange={() => togglePick(h.date)} />
                      {h.name}
                    </span>
                    <span className="text-muted">
                      {new Date(h.date + "T00:00:00Z").toLocaleDateString(undefined, {
                        timeZone: "UTC",
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted">
              {KENYA_SUGGESTION_NOTES.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" loading={adding} disabled={picked.size === 0} onClick={addPicked}>
                Add {picked.size} selected
              </Button>
              <Button type="button" variant="secondary" onClick={() => setSuggestYear(null)} disabled={adding}>
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
      <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-border pt-3">
        {error && <p className="text-xs text-status-red">{error}</p>}
        <div className="flex-1">
          <Label htmlFor="holidayName">New holiday</Label>
          <Input id="holidayName" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="w-40">
          <Label htmlFor="holidayDate">Date</Label>
          <Input
            id="holidayDate"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </div>
        <Button type="submit" loading={loading}>
          Add
        </Button>
      </form>
    </Card>
  );
}
