# Phase 31 — Accurate clock-in / clock-out times

Migration: `0032_server_authoritative_clock_time.sql`. Tests: `supabase/tests/phase31_clock_time.test.sql`, `src/lib/attendance/time.test.ts`.

## What was wrong

| # | Problem | Effect |
|---|---------|--------|
| 1 | Lateness, `work_date` and `first_clock_in_at` came from the **phone's clock** (`client_captured_at`). | A wrong or deliberately changed phone clock produced a wrong, pay-affecting record. |
| 2 | A tap whose reply was lost was queued and re-sent; nothing recognised it. | The same tap could be recorded twice. |
| 3 | No guard against an accidental double-tap. | Two clock-ins a second apart. |
| 4 | Server-rendered pages formatted times with no timezone and computed "today" in the server's zone (UTC on most hosts). | Clock-in shown 3 h early; between 00:00 and 03:00 EAT the dashboards looked at yesterday. |
| 5 | The clock button never refreshed after a tap. | It could keep saying "Clock In" after clocking in. |
| 6 | The offline queue was not tied to a person; a 401 deleted queued taps. | On a shared phone one person's tap could go out under another's login; a signed-out tap was lost. |

## How it works now

* **The database clock decides.** `record_clock_event_v2()` stamps every live tap with `clock_timestamp()`. The phone's time is stored as `device_reported_at` with the measured `clock_skew_seconds`, for audit only.
* **Offline-queued taps** (`p_queued = true`) keep the device time only inside strict bounds: not more than 120 s in the future, not older than 24 h, and later than the employee's own latest event. Otherwise the event is still recorded — never lost — at the time it reached the server, flagged `queued_time_rejected`.
* **Flags for admins.** `time_flagged` / `time_flag_reason` (`device_clock_skew`, `offline_queued`, `queued_time_rejected`). They show in *Admin → Reports → employee → Time check*.
* **Idempotent retries** via `attempt_id` (unique per employee), and a 60 s **double-tap guard** (same event type again returns the first event).
* `attendance_events.client_captured_at` keeps its name but now holds the **effective** time, so overtime (0031) and every other reader get the corrected time with no change.
* One copy of the geofence/lateness logic: the 0029 body moved unchanged into `_record_clock_event_core()`. The old 5-argument `record_clock_event()` remains as a trusted-time wrapper for tests/admin tooling and is **no longer executable by app users**.
* **Clock widget** shows the live server-synced time (and warns when the phone is more than 2 minutes off), confirms the recorded time ("Clocked in at 08:03 — on time"), refreshes after a tap, and scopes the offline queue to the signed-in employee.
* All attendance times are shown in Africa/Nairobi, 24-hour, via `src/lib/attendance/time.ts`; "today" is the Nairobi day.

## Rollout

1. Apply `0032` and deploy the app **together**. The old route calls `record_clock_event()`, which app users can no longer execute, so a tap during the gap between the two returns an error.
2. Existing events are back-filled: `device_reported_at = client_captured_at`, `time_source = 'device_legacy'`. No existing time changes.
3. Regenerate types with `npm run db:types` when convenient (this phase hand-edited `database.types.ts`).

## Known limits

* A live tap is stamped when it **reaches the server**, so GPS acquisition (up to the 15 s timeout) counts against the employee near the grace boundary. Pre-warming the GPS fix would remove this without trusting the phone.
* An offline tap's time is still the phone's claim (bounded and flagged, not verified).
* "Next action" is still decided from the Nairobi day's events, so a shift that crosses midnight shows "Clock In" after midnight.
