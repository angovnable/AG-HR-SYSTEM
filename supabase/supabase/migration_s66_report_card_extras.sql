-- ============================================================
-- InstaRatiba — migration_s66_report_card_extras.sql
--
-- Adds three school-profile columns:
--   1. current_term_ends_on  — mirrors next_term_begins_on (migration_s53),
--      set on the Settings > School Profile tab, shown on the report
--      card's student details card.
--   2. address                — school postal/physical address, shown
--      on the report card header below the motto.
--   3. email                  — school contact email, shown on the
--      report card header below the motto, next to the address.
--
-- No RLS changes needed: these are plain columns on `schools`, already
-- covered by the existing schools RLS policy (owner-scoped read/write).
-- ============================================================

alter table schools
  add column if not exists current_term_ends_on date,
  add column if not exists address text,
  add column if not exists email text;

comment on column schools.current_term_ends_on is 'Date the current term closes. Shown alongside next_term_begins_on on the report card.';
comment on column schools.address is 'School physical/postal address, printed on the report card header below the motto.';
comment on column schools.email is 'School contact email, printed on the report card header below the motto.';
