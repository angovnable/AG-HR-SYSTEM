-- 0024_organization_branding.sql
-- Phase 22 — Organisation Branding: logo, brand colour, address line
-- (FR-BRD-01 .. FR-BRD-05)
--
-- Consumed by the payslip redesign (Phase 23): a header band in the brand
-- colour, the logo on the left, the organisation name + address line beside it.
--
-- Data: three nullable columns on `organizations` (no separate table — there
-- are only three fields and `organizations` is already readable only by its
-- own members, see 0002). NULL brand_color means "use the default palette
-- value" (the app resolves it; src/lib/branding/color.ts).
--
-- Writes: `organizations` stays super_admin-write-only (0002). Org admins and
-- HR admins change branding ONLY through two SECURITY DEFINER functions that
-- validate, write, and add the audit_log row in one transaction:
--     update_organization_branding(brand_color, address_line)
--     set_organization_logo(logo_path)          -- null removes the logo
--
-- Storage: private bucket `organization-branding`, object path
-- `{organization_id}/logo.png` or `{organization_id}/logo.jpg`. PNG/JPEG only
-- and 2 MB at the bucket level; the app additionally checks the file's real
-- signature and dimensions before accepting it (SVG/WebP are not reliably
-- rendered by the PDF library). Members of the organisation can read (the
-- payslip generator runs as the employee); only its admins can write; nobody
-- from another organisation can do either.

-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
alter table public.organizations
  add column logo_path    text,
  add column brand_color  text,
  add column address_line text;

alter table public.organizations
  add constraint organizations_brand_color_hex
    check (brand_color is null or brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint organizations_address_line_len
    check (address_line is null or char_length(address_line) <= 200),
  add constraint organizations_logo_path_shape
    check (logo_path is null or logo_path ~ ('^' || id::text || '/logo\.(png|jpg)$'));

comment on column public.organizations.logo_path is
  'Phase 22: object path in the private organization-branding bucket, always {id}/logo.png or {id}/logo.jpg. Set only by set_organization_logo().';
comment on column public.organizations.brand_color is
  'Phase 22: #RRGGBB accent used on payslips. NULL = default palette colour (resolved in the app).';
comment on column public.organizations.address_line is
  'Phase 22: one line (address / registration number) printed in the payslip header or footer.';

-- ---------------------------------------------------------------------
-- 2. update_organization_branding — colour + address line
-- ---------------------------------------------------------------------
-- The WCAG contrast rule (>= 4.5 : 1 against white) is enforced by the server
-- action, not here: it is a presentation nicety, and re-implementing colour
-- maths in SQL would be a second copy to keep in sync. The hex format is
-- enforced by the table constraint above.
create or replace function public.update_organization_branding(p_brand_color text, p_address_line text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org     uuid := public.current_org_id();
  v_actor   uuid := auth.uid();
  v_color   text := nullif(btrim(coalesce(p_brand_color, '')), '');
  v_address text := nullif(btrim(coalesce(p_address_line, '')), '');
  v_old     public.organizations%rowtype;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can change the organisation''s branding.';
  end if;
  if v_color is not null and v_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Brand colour must look like #1F4E5F.';
  end if;
  if v_address is not null and char_length(v_address) > 200 then
    raise exception 'The address line can be at most 200 characters.';
  end if;

  select * into v_old from public.organizations where id = v_org for update;
  if not found then
    raise exception 'Organisation not found.';
  end if;

  v_color := upper(v_color);

  if v_old.brand_color is not distinct from v_color and v_old.address_line is not distinct from v_address then
    return;  -- nothing changed: no write, no audit noise
  end if;

  update public.organizations
  set brand_color = v_color, address_line = v_address
  where id = v_org;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'organization_branding_updated', 'organizations', v_org,
          jsonb_build_object(
            'brand_color_from', v_old.brand_color, 'brand_color_to', v_color,
            'address_changed', v_old.address_line is distinct from v_address));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. set_organization_logo — set / replace / remove
-- ---------------------------------------------------------------------
create or replace function public.set_organization_logo(p_logo_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org   uuid := public.current_org_id();
  v_actor uuid := auth.uid();
  v_old   text;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can change the organisation''s logo.';
  end if;

  select logo_path into v_old from public.organizations where id = v_org for update;

  if p_logo_path is not null then
    -- Only this organisation's own folder, and only the two allowed names.
    if p_logo_path !~ ('^' || v_org::text || '/logo\.(png|jpg)$') then
      raise exception 'Invalid logo path.';
    end if;
    if not exists (
      select 1 from storage.objects where bucket_id = 'organization-branding' and name = p_logo_path
    ) then
      raise exception 'The logo file was not uploaded.';
    end if;
  end if;

  if v_old is not distinct from p_logo_path and p_logo_path is null then
    return;
  end if;

  update public.organizations set logo_path = p_logo_path where id = v_org;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor,
          case when p_logo_path is null then 'organization_logo_removed' else 'organization_logo_changed' end,
          'organizations', v_org,
          jsonb_build_object('from', v_old, 'to', p_logo_path));
end;
$$;

revoke execute on function public.update_organization_branding(text, text) from public, anon;
revoke execute on function public.set_organization_logo(text) from public, anon;
grant execute on function public.update_organization_branding(text, text) to authenticated;
grant execute on function public.set_organization_logo(text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Storage bucket + policies
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('organization-branding', 'organization-branding', false, 2097152, array['image/png', 'image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Members of the organisation (and the super admin) can read its logo.
create policy "organization_branding_storage_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'organization-branding'
    and (
      public.is_super_admin()
      or (storage.foldername(name))[1] = public.current_org_id()::text
    )
  );

-- Only the organisation's own admins write, and only to their own folder.
-- INSERT + UPDATE are both needed because a replacement overwrites in place
-- (upsert); DELETE backs "remove logo".
create policy "organization_branding_storage_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'organization-branding'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (public.is_org_staff() or public.is_super_admin())
  );

create policy "organization_branding_storage_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'organization-branding'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (public.is_org_staff() or public.is_super_admin())
  )
  with check (
    bucket_id = 'organization-branding'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (public.is_org_staff() or public.is_super_admin())
  );

create policy "organization_branding_storage_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'organization-branding'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (public.is_org_staff() or public.is_super_admin())
  );
