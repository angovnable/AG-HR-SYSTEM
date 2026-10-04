/**
 * Phase 28B — grouping of same-day lateness notifications for the admin bell.
 *
 * run_day_close() writes ONE 'lateness_deduction_admin' notification per late
 * person (as the client asked), so a bad morning could flood the bell. These
 * helpers collapse same-day items into one expandable row while keeping every
 * person's detail reachable. There is no structured date field on a
 * notification, so groups are keyed by type + the Nairobi calendar date the
 * notification was created (day-close writes them all in one run).
 */
export const GROUPED_TYPES = ["lateness_deduction_admin"] as const;

type Groupable = { id: string; type: string; created_at: string; body: string };

export type BellEntry<T extends Groupable> =
  | { kind: "single"; item: T }
  | {
      kind: "group";
      key: string;
      type: string;
      dateKey: string;
      items: T[];
      /** Sum of the "KES n" amounts found in the bodies; null if any body couldn't be read. */
      totalKes: number | null;
    };

const NAIROBI_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Nairobi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function nairobiDateKey(iso: string): string {
  return NAIROBI_DAY.format(new Date(iso));
}

/** Pulls the KES amount out of "Jane Wanjiru: 45 min late on 10 Mar, KES 75 deducted". */
export function parseKesFromBody(body: string): number | null {
  const m = /KES\s([\d,]+(?:\.\d{1,2})?)/.exec(body);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * Collapses same-type, same-day groupable notifications (newest first in,
 * newest first out). Groups of one stay single. A group sits where its newest
 * member was, so ordering stays chronological.
 */
export function groupBellEntries<T extends Groupable>(items: T[]): BellEntry<T>[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    if (!(GROUPED_TYPES as readonly string[]).includes(item.type)) continue;
    const key = `${item.type}|${nairobiDateKey(item.created_at)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), item]);
  }

  const out: BellEntry<T>[] = [];
  const emitted = new Set<string>();
  for (const item of items) {
    const key = `${item.type}|${nairobiDateKey(item.created_at)}`;
    const bucket = buckets.get(key);
    if (!bucket || bucket.length < 2) {
      out.push({ kind: "single", item });
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    const amounts = bucket.map((b) => parseKesFromBody(b.body));
    out.push({
      kind: "group",
      key,
      type: item.type,
      dateKey: nairobiDateKey(item.created_at),
      items: bucket,
      totalKes: amounts.every((a) => a != null) ? amounts.reduce((s, a) => s + (a as number), 0) : null,
    });
  }
  return out;
}
