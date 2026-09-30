-- supabase/tests/phase17_backfill_seed.sql
--
-- Legacy data for testing the 0019 backfill. Run against a SCRATCH database
-- migrated through 0018 ONLY, then apply 0019, then run
-- phase17_backfill_verify.sql. Not transactional on purpose (0019 must see
-- the rows) — never run against a real project.
--
--   Org A (1111…): "Sales" x2 + "sales " (case/space variants), "Ops",
--                  existing department "Finance" with a legacy "FINANCE" text,
--                  ambiguous "Support" (two existing departments differing by case),
--                  one employee already on department_id whose text disagrees,
--                  a "Sales" department channel, an "Archive" channel (no members).
--   Org B (2222…): "Sales" — must become its OWN department, not Org A's.

insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid, 'u' || i || '@seed.test'
from generate_series(1, 12) i;

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.departments (id, organization_id, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Finance'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Support'),
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'support'),
  ('aaaaaaaa-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'Engineering');

insert into public.profiles (id, organization_id, role, full_name, username, email, department, department_id, status) values
  ('00000000-0000-0000-0000-000000000101', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'u1@seed.test', null, null, 'active'),
  ('00000000-0000-0000-0000-000000000102', '11111111-1111-1111-1111-111111111111', 'employee', 'S One',   's1', 'u2@seed.test',  'Sales',   null, 'active'),
  ('00000000-0000-0000-0000-000000000103', '11111111-1111-1111-1111-111111111111', 'employee', 'S Two',   's2', 'u3@seed.test',  'Sales',   null, 'active'),
  ('00000000-0000-0000-0000-000000000104', '11111111-1111-1111-1111-111111111111', 'employee', 'S Three', 's3', 'u4@seed.test',  'sales ',  null, 'active'),
  ('00000000-0000-0000-0000-000000000105', '11111111-1111-1111-1111-111111111111', 'employee', 'Ops One', 'o1', 'u5@seed.test',  'Ops',     null, 'active'),
  ('00000000-0000-0000-0000-000000000106', '11111111-1111-1111-1111-111111111111', 'employee', 'Fin One', 'f1', 'u6@seed.test',  'FINANCE', null, 'active'),
  ('00000000-0000-0000-0000-000000000107', '11111111-1111-1111-1111-111111111111', 'employee', 'Sup One', 'p1', 'u7@seed.test',  'Support', null, 'active'),
  ('00000000-0000-0000-0000-000000000108', '11111111-1111-1111-1111-111111111111', 'employee', 'Eng One', 'e1', 'u8@seed.test',  'Legacy text says IT', 'aaaaaaaa-0000-0000-0000-000000000004', 'active'),
  ('00000000-0000-0000-0000-000000000109', '11111111-1111-1111-1111-111111111111', 'employee', 'None One','n1', 'u9@seed.test',  null,      null, 'active'),
  ('00000000-0000-0000-0000-000000000110', '11111111-1111-1111-1111-111111111111', 'employee', 'Blank One','b1','u10@seed.test', '   ',     null, 'active'),
  ('00000000-0000-0000-0000-000000000111', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin','bob','u11@seed.test', null,     null, 'active'),
  ('00000000-0000-0000-0000-000000000112', '22222222-2222-2222-2222-222222222222', 'employee', 'Beth Emp', 'beth','u12@seed.test','Sales',   null, 'active');

insert into public.conversations (id, organization_id, type, department, title, created_by) values
  ('cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'department', 'Sales',   'Sales department',   '00000000-0000-0000-0000-000000000101'),
  ('cccccccc-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'department', 'Archive', 'Archive department', '00000000-0000-0000-0000-000000000101'),
  ('cccccccc-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'department', 'Support', 'Support department', '00000000-0000-0000-0000-000000000101'),
  ('cccccccc-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'broadcast',  null,      'All staff',          '00000000-0000-0000-0000-000000000101');
