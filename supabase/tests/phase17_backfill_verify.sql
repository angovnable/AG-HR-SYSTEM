-- supabase/tests/phase17_backfill_verify.sql
-- Run after phase17_backfill_seed.sql (at 0018) and migration 0019. See the seed file.
\set ON_ERROR_STOP on
create or replace function pg_temp.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

-- exit criterion: no employee has a department text value without a department_id
select pg_temp.eq('no employee has legacy text without a department_id (except the ambiguous ones)',
  (select string_agg(full_name, ',' order by full_name) from public.profiles
    where nullif(btrim(department), '') is not null and department_id is null),
  'Sup One');

select pg_temp.eq('Sales variants collapse into ONE new department in Org A',
  (select count(*) from public.departments where organization_id = '11111111-1111-1111-1111-111111111111' and lower(name) = 'sales')::text, '1');
select pg_temp.eq('the most common spelling names it',
  (select name from public.departments where organization_id = '11111111-1111-1111-1111-111111111111' and lower(name) = 'sales'), 'Sales');
select pg_temp.eq('all three Sales employees share that department',
  (select count(distinct department_id) from public.profiles where full_name in ('S One','S Two','S Three'))::text, '1');
select pg_temp.eq('"FINANCE" maps to the EXISTING "Finance" (no duplicate created)',
  (select department_id::text from public.profiles where full_name = 'Fin One'), 'aaaaaaaa-0000-0000-0000-000000000001');
select pg_temp.eq('Finance was not duplicated',
  (select count(*) from public.departments where organization_id = '11111111-1111-1111-1111-111111111111' and lower(name) = 'finance')::text, '1');
select pg_temp.eq('Ops department created', 
  (select count(*) from public.departments where organization_id = '11111111-1111-1111-1111-111111111111' and name = 'Ops')::text, '1');
select pg_temp.eq('ambiguous "Support" is NOT guessed',
  (select department_id::text from public.profiles where full_name = 'Sup One'), null);
select pg_temp.eq('ambiguous value is reported',
  (select count(*) from public.department_backfill_report where issue = 'ambiguous_existing_departments' and legacy_value = 'Support')::text, '2'); -- employee + channel
select pg_temp.eq('Org B Sales is its own department',
  (select (d.organization_id = '22222222-2222-2222-2222-222222222222')::text
     from public.profiles p join public.departments d on d.id = p.department_id where p.full_name = 'Beth Emp'), 'true');
select pg_temp.eq('existing department_id wins over disagreeing legacy text',
  (select department_id::text from public.profiles where full_name = 'Eng One'), 'aaaaaaaa-0000-0000-0000-000000000004');
select pg_temp.eq('mismatch is reported',
  (select count(*) from public.department_backfill_report where issue = 'id_text_mismatch')::text, '1');
select pg_temp.eq('blank / null legacy values stay unassigned without noise',
  (select count(*) from public.profiles where full_name in ('None One','Blank One') and department_id is not null)::text, '0');
select pg_temp.eq('Sales channel mapped to the same department as its members',
  (select (c.department_id = p.department_id)::text from public.conversations c, public.profiles p
    where c.id = 'cccccccc-0000-0000-0000-000000000001' and p.full_name = 'S One'), 'true');
select pg_temp.eq('memberless channel "Archive" got a department so its history stays reachable',
  (select (department_id is not null)::text from public.conversations where id = 'cccccccc-0000-0000-0000-000000000002'), 'true');
select pg_temp.eq('ambiguous channel left unassigned',
  (select department_id::text from public.conversations where id = 'cccccccc-0000-0000-0000-000000000003'), null);
select pg_temp.eq('backfill wrote NO department history (it is not a reallocation)',
  (select count(*) from public.employee_department_history)::text, '0');
select pg_temp.eq('department_created rows: Sales, Ops, Archive',
  (select string_agg(legacy_value, ',' order by legacy_value) from public.department_backfill_report where issue = 'department_created' and organization_id = '11111111-1111-1111-1111-111111111111'), 'Archive,Ops,Sales');
\echo ALL PHASE 17 BACKFILL CHECKS PASSED
