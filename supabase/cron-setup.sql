-- cron-setup.sql
--
-- NOT a numbered migration — run this manually, once, directly in the
-- Supabase SQL Editor (or via `psql`) after confirming pg_cron is
-- available on your plan (Database > Extensions in the dashboard).
--
-- Why this isn't in supabase/migrations/: `create extension pg_cron` can
-- fail depending on the Supabase plan/project configuration, and a
-- migration that might fail would block `supabase db push` for every
-- migration after it, for reasons that have nothing to do with this
-- project's own schema. Scheduling is treated as an environment/ops
-- concern here, not a schema concern.
--
-- run_day_close() itself (see 0004_payroll.sql) is idempotent and safe
-- to re-run for the same date, so a missed or double-fired cron run is
-- not a correctness risk.

create extension if not exists pg_cron with schema extensions;

-- Runs at 00:15 UTC = 03:15 Africa/Nairobi (EAT, UTC+3), comfortably
-- after midnight local time so "yesterday" (the default argument) is
-- fully finished before the batch runs.
select cron.schedule(
  'run-day-close',
  '15 0 * * *',
  $$select public.run_day_close();$$
);

-- To change the schedule later:
--   select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'run-day-close'), schedule := '<new cron expression>');
-- To unschedule entirely:
--   select cron.unschedule('run-day-close');
-- To check recent run history:
--   select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'run-day-close') order by start_time desc limit 20;

-- If pg_cron isn't available on your plan: use a Supabase Edge Function
-- on a schedule (Dashboard > Edge Functions > Schedules) that calls
-- `select public.run_day_close();` via the Postgres connection instead —
-- the function itself doesn't care which mechanism invokes it.

-- ---------------------------------------------------------------------
-- Phase 9 — check_expiring_documents() (see 0012_document_management.sql).
-- Once a day is enough: the function's own alert-once guard
-- (expiry_alert_sent_at / contract_expiry_alert_sent_at) makes more
-- frequent runs pointless, not just wasteful. Runs shortly after
-- run-day-close so both jobs land in the same off-hours window.
-- ---------------------------------------------------------------------
select cron.schedule(
  'check-expiring-documents',
  '30 0 * * *',
  $$select public.check_expiring_documents();$$
);

-- To unschedule: select cron.unschedule('check-expiring-documents');

-- ---------------------------------------------------------------------
-- Phase 19 — ensure_pay_periods() (see 0021_pay_periods.sql).
-- Opens the current Africa/Nairobi month for every organization. Runs at
-- 00:05 UTC = 03:05 EAT, i.e. after Nairobi midnight, and is idempotent, so
-- running it every day (not just on the 1st) also self-heals a missed run.
-- ---------------------------------------------------------------------
select cron.schedule(
  'ensure-pay-periods',
  '5 0 * * *',
  $$select public.ensure_pay_periods();$$
);

-- To unschedule: select cron.unschedule('ensure-pay-periods');

-- ---------------------------------------------------------------------
-- Phase 30 — run_overtime_check() (see 0031_overtime.sql).
-- Finds employees still clocked in past their site's overtime start time,
-- opens a record and tells the admins, and completes records when the
-- employee clocks out. Every 15 minutes; idempotent, so a missed or doubled
-- run is harmless. (The "cron.schedule" expression is UTC, but "every 15
-- minutes" has no timezone: the function does all date maths in
-- Africa/Nairobi itself.) Admins can also press "Check now" on /admin/overtime.
-- ---------------------------------------------------------------------
select cron.schedule(
  'run-overtime-check',
  '*/15 * * * *',
  $$select public.run_overtime_check();$$
);

-- To unschedule: select cron.unschedule('run-overtime-check');
