-- supabase/tests/phase22_branding.test.sql
--
-- Phase 22 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0024:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase22_branding.test.sql
-- One transaction, ROLLED BACK. Never run against production.

begin;

create schema t22;
grant usage on schema t22 to authenticated;

create function t22.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t22.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t22.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_fragment is not null and position(lower(p_fragment) in lower(sqlerrm)) = 0 then
      raise exception 'FAIL: % (raised "%" but expected it to mention "%")', p_label, sqlerrm, p_fragment;
    end if;
    raise notice 'pass: % (%)', p_label, left(sqlerrm, 70);
    return;
  end;
  raise exception 'FAIL: % (statement succeeded but should have been rejected)', p_label;
end $$;
grant execute on all functions in schema t22 to authenticated;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('a2','hal@a.test'),('e1','e1@a.test'),('b1','bob@b.test')) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'), ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', 'active', true, false);

-- ===================================================== colour + address: permissions & validation
select t22.act_as('00000000-0000-0000-0000-0000000000e1');
select t22.fails('employee cannot change branding', $q$select public.update_organization_branding('#7B1E3A', 'x')$q$, 'administrator');

select t22.act_as('00000000-0000-0000-0000-0000000000a1');
select t22.fails('bad hex rejected', $q$select public.update_organization_branding('blue', 'x')$q$, 'colour');
select t22.fails('address over 200 chars rejected', format($q$select public.update_organization_branding(null, %L)$q$, repeat('x', 201)), '200');
select public.update_organization_branding('#7b1e3a', '  P.O. Box 1, Nairobi  ');
select t22.eq('colour stored upper-case', (select brand_color from public.organizations where id = '11111111-1111-1111-1111-111111111111'), '#7B1E3A');
select t22.eq('address trimmed', (select address_line from public.organizations where id = '11111111-1111-1111-1111-111111111111'), 'P.O. Box 1, Nairobi');
select t22.eq('change audited', (select count(*) from public.audit_log where action = 'organization_branding_updated')::text, '1');
select public.update_organization_branding('#7B1E3A', 'P.O. Box 1, Nairobi');
select t22.eq('no-op save writes no audit row', (select count(*) from public.audit_log where action = 'organization_branding_updated')::text, '1');

select t22.act_as('00000000-0000-0000-0000-0000000000a2');
select public.update_organization_branding(null, '');
select t22.eq('hr admin can reset to default (null)', (select coalesce(brand_color, 'null') || '/' || coalesce(address_line, 'null') from public.organizations where id = '11111111-1111-1111-1111-111111111111'), 'null/null');

-- ===================================================== other organisation is untouched / invisible
select t22.act_as('00000000-0000-0000-0000-0000000000b1');
select public.update_organization_branding('#003366', 'Org B Street');
select t22.eq('org B change lands on org B only', (select brand_color from public.organizations where id = '22222222-2222-2222-2222-222222222222'), '#003366');
select t22.eq('org B admin cannot see org A row', (select count(*) from public.organizations where id = '11111111-1111-1111-1111-111111111111')::text, '0');
reset role;
select t22.eq('org A unaffected by org B', (select coalesce(brand_color, 'null') from public.organizations where id = '11111111-1111-1111-1111-111111111111'), 'null');

-- ===================================================== logo path rules
select t22.act_as('00000000-0000-0000-0000-0000000000a1');
select t22.fails('logo must exist in storage', $q$select public.set_organization_logo('11111111-1111-1111-1111-111111111111/logo.png')$q$, 'not uploaded');
select t22.fails('cannot point at another org''s folder', $q$select public.set_organization_logo('22222222-2222-2222-2222-222222222222/logo.png')$q$, 'invalid');
select t22.fails('wrong extension rejected', $q$select public.set_organization_logo('11111111-1111-1111-1111-111111111111/logo.svg')$q$, 'invalid');
select t22.fails('wrong name rejected', $q$select public.set_organization_logo('11111111-1111-1111-1111-111111111111/evil.png')$q$, 'invalid');

reset role;
insert into storage.objects (bucket_id, name, owner) values ('organization-branding', '11111111-1111-1111-1111-111111111111/logo.png', '00000000-0000-0000-0000-0000000000a1');
insert into storage.objects (bucket_id, name, owner) values ('organization-branding', '22222222-2222-2222-2222-222222222222/logo.jpg', '00000000-0000-0000-0000-0000000000b1');

select t22.act_as('00000000-0000-0000-0000-0000000000a1');
select public.set_organization_logo('11111111-1111-1111-1111-111111111111/logo.png');
select t22.eq('logo path saved', (select logo_path from public.organizations where id = '11111111-1111-1111-1111-111111111111'), '11111111-1111-1111-1111-111111111111/logo.png');
select t22.eq('logo change audited', (select count(*) from public.audit_log where action = 'organization_logo_changed')::text, '1');

reset role;
select t22.fails('table constraint blocks a foreign path even for a privileged writer',
  $q$update public.organizations set logo_path = '22222222-2222-2222-2222-222222222222/logo.png' where id = '11111111-1111-1111-1111-111111111111'$q$);

-- ===================================================== storage visibility (members read, outsiders do not)
select t22.act_as('00000000-0000-0000-0000-0000000000a1');
select t22.eq('admin can read own logo object', (select count(*) from storage.objects where bucket_id = 'organization-branding' and name = '11111111-1111-1111-1111-111111111111/logo.png')::text, '1');
select t22.eq('admin cannot see other org''s logo object', (select count(*) from storage.objects where bucket_id = 'organization-branding' and name = '22222222-2222-2222-2222-222222222222/logo.jpg')::text, '0');
select t22.act_as('00000000-0000-0000-0000-0000000000e1');
select t22.eq('employee can read own org logo (payslip generator)', (select count(*) from storage.objects where bucket_id = 'organization-branding' and name = '11111111-1111-1111-1111-111111111111/logo.png')::text, '1');
select t22.fails('employee cannot upload a logo',
  $q$insert into storage.objects (bucket_id, name, owner) values ('organization-branding', '11111111-1111-1111-1111-111111111111/logo.jpg', '00000000-0000-0000-0000-0000000000e1')$q$);
select t22.act_as('00000000-0000-0000-0000-0000000000b1');
select t22.fails('other org admin cannot write into org A''s folder',
  $q$insert into storage.objects (bucket_id, name, owner) values ('organization-branding', '11111111-1111-1111-1111-111111111111/logo.jpg', '00000000-0000-0000-0000-0000000000b1')$q$);
delete from storage.objects where bucket_id = 'organization-branding' and name = '11111111-1111-1111-1111-111111111111/logo.png';
reset role;
select t22.eq('other org admin cannot delete org A''s logo', (select count(*) from storage.objects where bucket_id = 'organization-branding' and name = '11111111-1111-1111-1111-111111111111/logo.png')::text, '1');

-- ===================================================== bucket config
select t22.eq('bucket is private', (select public::text from storage.buckets where id = 'organization-branding'), 'false');
select t22.eq('bucket limited to 2 MB', (select file_size_limit::text from storage.buckets where id = 'organization-branding'), '2097152');
select t22.eq('bucket allows PNG/JPEG only', (select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'organization-branding'), 'image/png,image/jpeg');

-- ===================================================== removal
select t22.act_as('00000000-0000-0000-0000-0000000000a2');
select public.set_organization_logo(null);
select t22.eq('logo removed', (select coalesce(logo_path, 'null') from public.organizations where id = '11111111-1111-1111-1111-111111111111'), 'null');
select t22.eq('removal audited', (select count(*) from public.audit_log where action = 'organization_logo_removed')::text, '1');
select public.set_organization_logo(null);
select t22.eq('removing again is a no-op', (select count(*) from public.audit_log where action = 'organization_logo_removed')::text, '1');

rollback;
