# Phase 18 — Multi-Recipient Messaging

Maps to FR-MSG-06 to FR-MSG-10 (Development Guide Extension 2). Migration: `supabase/migrations/0020_multi_recipient_messaging.sql`. Depends on Phase 16 (threads) and Phase 17 (`department_id`).

## Behaviour
- Admin > Messages > New > **Several people**: searchable multi-select; department chips add/remove a whole department (a **snapshot** of its members now — not the live department channel); filter by work location (and role when the list has more than one); select all shown / clear; chips; live "N selected"; limit 200. A review step states the exact count and how replies behave before sending.
- **Individual (default):** the message is delivered into each recipient's own direct thread with the admin (existing thread reused, one per pair). Recipients cannot see who else got it; replies are private.
- **Group (toggle):** new `group` conversation with explicit participants (admin + recipients). Two-way: any participant may post; non-participants cannot read or post. Broadcast/department channels remain admin-post-only.
- One image upload per send (`{org}/bulk/…`), referenced by every message; readable by anyone who can read a message that uses it.
- Each recipient gets a Phase 16 `new_message` notification (group replies notify the other participants).

## Enforced in the database (`send_bulk_message()`, SECURITY DEFINER)
Caller is an active admin; every recipient is an **active employee of the caller's own organization** (otherwise the whole send is rejected — also what blocks cross-tenant targeting); max 200; one transaction (all-or-nothing); exactly one `audit_log` row (`bulk_message_sent`: mode, count, short selection summary, has_image); attachment path must be `{own org}/bulk/…`.

## Notes
- If a send fails after the image uploaded, the file stays in storage (and is reused on retry within the form). No cleanup job yet.
- A department chip only counts employees who are active and have that department; employees without a department can still be picked individually.
- Group threads show participant names to each other — the review step says so.

## Tests
- `psql … -f supabase/tests/phase18_bulk_messaging.test.sql` (52 assertions, rolled back; needs Supabase's `storage.objects`): individual vs group delivery, private replies, unselected employees see nothing, dedupe/sender removal, validation, all-or-nothing, cap 200/201, cross-tenant both directions, group two-way/non-participant denial, broadcast still admin-only, attachment policies.
- `npm test`: `selection.test.ts` (picker logic, 12) and a group-title case in `format.test.ts`.
- Phase 16 and 17 SQL suites still pass on 0020.

## Rollout
Apply 0020 and deploy together. `npm run db:types` afterwards (types were hand-edited).
