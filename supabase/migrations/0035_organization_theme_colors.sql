-- 0035_organization_theme_colors.sql
-- Change request batch 4 — item 7: per-organisation theme colours.
--
-- Each organisation can choose three colours that are applied across its whole
-- interface (not only payslips):
--     primary    organizations.brand_color   (already exists since 0024; also
--                                             the payslip header colour)
--     secondary  organizations.secondary_color   (new)
--     accent     organizations.accent_color      (new) — the "complement":
--                                             links, focus rings and highlights
-- NULL means "use the platform default" for that colour, resolved in the app
-- (src/lib/branding/theme.ts). Status colours (green / amber / red) are
-- deliberately NOT themeable: they carry meaning.
--
-- Writes go through one SECURITY DEFINER function, like branding (0024):
-- validate, write and audit in a single transaction. The readability (contrast)
-- rules live in the server action / theme.ts, not here, for the same reason as
-- 0024: a second copy of the colour maths in SQL would drift.

alter table public.organizations
  add column if not exists secondary_color text,
  add column if not exists accent_color    text;

alter table public.organizations
  drop constraint if exists organizations_secondary_color_hex,
  drop constraint if exists organizations_accent_color_hex;
alter table public.organizations
  add constraint organizations_secondary_color_hex
    check (secondary_color is null or secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint organizations_accent_color_hex
    check (accent_color is null or accent_color ~ '^#[0-9A-Fa-f]{6}$');

comment on column public.organizations.secondary_color is
  'Change request 7: #RRGGBB used for secondary buttons / soft backgrounds. NULL = platform default.';
comment on column public.organizations.accent_color is
  'Change request 7: #RRGGBB "complement" colour used for links, focus rings and highlights. NULL = platform default.';

create or replace function public.update_organization_theme(
  p_primary   text,
  p_secondary text,
  p_accent    text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org     uuid := public.current_org_id();
  v_actor   uuid := auth.uid();
  v_primary   text := upper(nullif(btrim(coalesce(p_primary, '')), ''));
  v_secondary text := upper(nullif(btrim(coalesce(p_secondary, '')), ''));
  v_accent    text := upper(nullif(btrim(coalesce(p_accent, '')), ''));
  v_old     public.organizations%rowtype;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can change the organisation''s theme colours.';
  end if;
  if (v_primary   is not null and v_primary   !~ '^#[0-9A-F]{6}$')
  or (v_secondary is not null and v_secondary !~ '^#[0-9A-F]{6}$')
  or (v_accent    is not null and v_accent    !~ '^#[0-9A-F]{6}$') then
    raise exception 'Colours must look like #1F4E5F.';
  end if;

  select * into v_old from public.organizations where id = v_org for update;
  if not found then
    raise exception 'Organisation not found.';
  end if;

  if v_old.brand_color     is not distinct from v_primary
 and v_old.secondary_color is not distinct from v_secondary
 and v_old.accent_color    is not distinct from v_accent then
    return;  -- nothing changed: no write, no audit noise
  end if;

  update public.organizations
  set brand_color = v_primary, secondary_color = v_secondary, accent_color = v_accent
  where id = v_org;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'organization_theme_updated', 'organizations', v_org,
          jsonb_build_object(
            'primary_from',   v_old.brand_color,     'primary_to',   v_primary,
            'secondary_from', v_old.secondary_color, 'secondary_to', v_secondary,
            'accent_from',    v_old.accent_color,    'accent_to',    v_accent));
end;
$$;

comment on function public.update_organization_theme(text, text, text) is
  'Change request 7. Sets primary (brand_color), secondary and accent colours for the caller''s own organisation; NULL resets a colour to the default. Audited.';

revoke all on function public.update_organization_theme(text, text, text) from public, anon;
grant execute on function public.update_organization_theme(text, text, text) to authenticated;
