# Phase 16 — Messaging Repair & Realtime Verification

Maps to FR-MSG-01 to FR-MSG-05 (Development Guide Extension 2). Migration:
`supabase/migrations/0018_messaging_repair.sql`.

## Step 1 — Diagnosis

**Status of production verification: NOT YET DONE.** The work below was
diagnosed from the repo and reproduced against a scratch Postgres built from
migrations 0001–0017 with Supabase `auth`/`storage` stubs. Nothing here has
been run against the live Supabase project. Run
`supabase/diagnostics/phase16_messaging_diagnose.sql` there (read-only) and
paste the results into the table at the bottom before applying 0018.

### Root causes found (reproduced on scratch DB)

| # | Symptom | Cause |
|---|---|---|
| 1 | Employee cannot start a thread: `new row violates row-level security policy for table "conversations"` | `getOrCreateDirectConversation()` did insert-then-read-back. `conversations_select` needs the caller to already be a participant (participants were inserted afterwards); only org staff pass through `is_org_staff()`. |
| 2 | Employee's "Message Admin" says "No Admin is set up to message yet" | `profiles_select` lets an employee read only their own row, so the picker's `profiles` query returned 0 admins. |
| 3 | Employee sees "Direct message" / "Unknown" for the admin in every thread | Same policy: the `profiles(full_name)` embed and sender lookup return null for other people's rows. |
| 4 | Duplicate direct threads | No database uniqueness; the lookup only inspected the caller's *first* direct conversation. |
| 5 | No message alerts; inbox stale and ordered by thread creation | No `new_message` notification type; no realtime on the inbox. |

Not a finding: an earlier concern that an employee could add themselves to
someone else's thread via `conversation_participants_insert` was tested and
is blocked incidentally (the policy's sub-select is itself subject to RLS).
The insert path is now closed outright regardless.

### Still to confirm on production
- `messages` and `notifications` are in `supabase_realtime` (0018 re-asserts this idempotently).
- Policies on `conversations`, `conversation_participants`, `messages`, `storage.objects` match the repo (0018 re-asserts these too).
- Exact live error text for the three cases in the guide: admin starts a thread, employee starts a thread, either side sends into an existing thread.

## What changed

- `start_direct_conversation(other)` — SECURITY DEFINER; validates both parties are active members of the same org, enforces *Admins → Employees, Employees → Admin only*, find-or-create via `conversations.direct_pair_key` (partial unique index), inserts both participants atomically. The only way to create a direct thread.
- `list_message_contacts()` and `conversation_people(ids, include_senders)` — narrow definer functions so employees can pick an admin and see names without loosening `profiles_select`.
- Client inserts into `conversation_participants` and direct `conversations` are closed; broadcast/department creation stays staff-only.
- `conversations.last_message_at` / `last_message_preview` (trigger-maintained) — inbox orders by last activity without loading every message.
- `new_message` notifications (direct: other participant; broadcast/department: active employee recipients). **Fan-out is capped at 500 notifications per message**; recipients beyond the cap still see the message live, they only miss the bell entry. Fan-out failures downgrade to a warning and never block the message.
- Inbox pages refresh live on message INSERT (`InboxLiveUpdates`); thread view appends the sender's own message from the server response, re-fetches after a reconnect, and shows a notice if Realtime drops; the bell marks a `new_message` read on arrival if its thread is open.
- Image upload: filenames are sanitized for storage keys and the real error is shown.

## Legacy data handling
The backfill keys only the **oldest** two-participant direct thread per pair.
Duplicate and half-created threads keep a NULL key and remain readable;
no messages are moved or deleted. Staff can see every direct thread in their
org (unchanged, per `can_access_conversation()`).

## Tests
- `supabase/tests/phase16_messaging.test.sql` (53 assertions, rolled back; includes *an employee cannot read another employee's direct thread*, cross-org isolation, the who-can-message-whom matrix, notification targeting, and the 500 cap):
  `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase16_messaging.test.sql`
  Run it on a local/staging database, never production.
- `npm test` — added `sortByLastActivity` / `otherParticipantName` unit tests.

## Rollout
1. Run the diagnostic script on production; record output below.
2. Apply `0018_messaging_repair.sql` (`supabase db push` / SQL editor).
3. Run `npm run db:types` to regenerate `database.types.ts` (it was hand-edited to match).
4. Deploy the app. Deploy order matters little, but the app depends on the new functions, so migrate first.
5. Manual two-browser pass (admin + employee): each starts a thread; text + image both ways arrive within a second or two; inbox list and bell update without refresh; broadcast and department messages reach the right employees live.

## Known limits / follow-ups
- Realtime delivery itself was **not** exercised here (no Realtime server in the scratch environment) — step 5 above is the real check.
- Department channels still match on the legacy `profiles.department` text; Phase 17 moves `can_access_conversation()` and the fan-out to `department_id`.
- Staff inbox subscribes to all message INSERTs in their org (RLS-filtered) and refreshes on each; fine at current scale, revisit with very chatty orgs.

## Production findings (fill in)
| Check | Result |
|---|---|
| Policies match repo | |
| `messages` in realtime publication | |
| `notifications` in realtime publication | |
| Admin starts thread — error text | |
| Employee starts thread — error text | |
| Send into existing thread — error text | |
