-- 0013_performance.sql
-- Phase 11 — Performance Management & KPIs (FR-PERF-01 to FR-PERF-08)
--
-- Depends on Phase 8 (0011_org_structure.sql): department_id for KPI
-- scoping, and is_direct_manager() for the manager-can-act-on-their-own-
-- reports check this phase was called out as the second consumer of.
--
-- Self-assessment and manager-assessment are modeled as two
-- performance_reviews rows per period (review_type = 'self' | 'manager'),
-- per the Extension Guide's note to keep this close to the event-style
-- rows the rest of the schema already uses (leave_requests, deductions)
-- rather than one wide table with self_* / manager_* column pairs.

-- ---------------------------------------------------------------------
-- kpi_definitions — FR-PERF-01. Org-wide (department_id null) or scoped
-- to one department, Admin-defined, reused across review cycles rather
-- than copied per-cycle (a wording tweak to a KPI should apply going
-- forward without touching already-submitted reviews, which is why
-- performance_review_scores stores its own score/comment per review
-- rather than re-deriving anything from this table at read time).
-- ---------------------------------------------------------------------
create table public.kpi_definitions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  department_id    uuid references public.departments (id),
  name             text not null,
  description      text,
  target_type      text not null default 'rating'
                     check (target_type in ('rating', 'numeric', 'percentage', 'boolean')),
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (organization_id, department_id, name)
);

comment on table public.kpi_definitions is
  'FR-PERF-01. department_id null = org-wide KPI (e.g. "Punctuality"), set = department-specific (e.g. "Units sewn per shift" for Production). target_type is descriptive only (drives how the score input renders — a 1-5 rating vs a numeric/percentage/yes-no target); the actual score is always stored as numeric(5,2) in performance_review_scores regardless of target_type, same "one flexible column, UI interprets it" approach as deductions.amount.';

create trigger kpi_definitions_set_updated_at
  before update on public.kpi_definitions
  for each row execute function public.set_updated_at();

alter table public.kpi_definitions enable row level security;

create policy "kpi_definitions_select"
  on public.kpi_definitions
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Every role can read the KPI list — an employee filling in a
  -- self-assessment and a manager scoring a report both need to see the
  -- same definitions the Admin published.

create policy "kpi_definitions_insert"
  on public.kpi_definitions
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "kpi_definitions_update"
  on public.kpi_definitions
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — same soft-delete convention as departments/positions
-- (0011): deactivate (status = 'inactive') instead, since past
-- performance_review_scores rows reference a KPI by id and must keep
-- resolving to a real definition for historical reviews to render.

-- ---------------------------------------------------------------------
-- organization_settings — one more Admin-configurable knob, same table
-- Phase 3/9 (0004/0012) already extended.
-- ---------------------------------------------------------------------
alter table public.organization_settings
  add column performance_review_cycle text not null default 'annual'
    constraint organization_settings_performance_review_cycle_check
      check (performance_review_cycle in ('quarterly', 'annual'));

comment on column public.organization_settings.performance_review_cycle is
  'FR-PERF-02. Descriptive default only — it suggests a period length when an Admin opens a new cycle on /admin/performance, it does not itself create review rows or enforce period_start/period_end on performance_reviews (an Admin can still pick an arbitrary date range for a one-off or catch-up cycle).';

-- ---------------------------------------------------------------------
-- performance_reviews — FR-PERF-03 to FR-PERF-06.
-- ---------------------------------------------------------------------
create table public.performance_reviews (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  profile_id      uuid not null references public.profiles (id),
  reviewer_id     uuid references public.profiles (id),
  review_type     text not null check (review_type in ('self', 'manager')),
  period_start    date not null,
  period_end      date not null,
  status          text not null default 'draft' check (status in ('draft', 'submitted', 'acknowledged')),
  overall_score   numeric(5, 2),
  comments        text,
  submitted_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  check (period_end >= period_start),
  -- A 'self' row is always the employee reviewing themselves — reviewer_id
  -- stays null rather than duplicating profile_id, so "rows where I am
  -- reviewer_id" cleanly means "reviews I owe as a manager," nothing else.
  check (
    (review_type = 'self' and reviewer_id is null)
    or (review_type = 'manager' and reviewer_id is not null and reviewer_id <> profile_id)
  ),
  unique (organization_id, profile_id, review_type, period_start, period_end)
);

comment on table public.performance_reviews is
  'FR-PERF-03/06. One row per (employee, review_type, period) — a full review cycle for one employee is the pair of rows sharing the same profile_id/period_start/period_end, one review_type=''self'' and one review_type=''manager''. acknowledged status (FR-PERF-06) is set by the employee after reading a submitted manager review; it never applies to review_type=''self''.';

create index performance_reviews_profile_idx
  on public.performance_reviews (profile_id, period_start);

create index performance_reviews_reviewer_idx
  on public.performance_reviews (reviewer_id, status);

create trigger performance_reviews_set_updated_at
  before update on public.performance_reviews
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- performance_reviews_guard_update() — mirrors profiles_guard_self_update
-- (0011): RLS's using()/with check() alone can't stop a non-staff caller
-- from smuggling an edit to a column they shouldn't touch (or a status
-- jump that skips draft->submitted->acknowledged) once a row is already
-- visible/updatable to them, so the column/transition rules live here,
-- and the RLS policies below stay focused on "which rows," not "which
-- columns."
-- ---------------------------------------------------------------------
create or replace function public.performance_reviews_guard_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_super_admin() or public.is_org_staff() then
    return new;
  end if;

  -- Identity/period columns are never editable by anyone other than
  -- staff, regardless of which of the three self-service paths below
  -- applies — reassigning a review to a different employee, reviewer, or
  -- period is a delete-and-recreate, not an edit.
  new.organization_id := old.organization_id;
  new.profile_id := old.profile_id;
  new.reviewer_id := old.reviewer_id;
  new.review_type := old.review_type;
  new.period_start := old.period_start;
  new.period_end := old.period_end;

  if old.review_type = 'self' and old.profile_id = auth.uid() then
    -- Employee editing their own self-assessment: free to edit
    -- comments/overall_score and to submit, but only while still draft;
    -- once submitted it's frozen from this side (hr_admin/org_admin can
    -- still correct it, per the branch above).
    if old.status <> 'draft' then
      new.status := old.status;
      new.comments := old.comments;
      new.overall_score := old.overall_score;
    elsif new.status not in ('draft', 'submitted') then
      new.status := old.status;
    end if;
    if new.status = 'submitted' and old.status = 'draft' then
      new.submitted_at := now();
    end if;

  elsif old.review_type = 'manager' and old.reviewer_id = auth.uid() then
    -- Manager scoring one of their own direct reports: same draft-only
    -- edit window as the self path above.
    if old.status <> 'draft' then
      new.status := old.status;
      new.comments := old.comments;
      new.overall_score := old.overall_score;
    elsif new.status not in ('draft', 'submitted') then
      new.status := old.status;
    end if;
    if new.status = 'submitted' and old.status = 'draft' then
      new.submitted_at := now();
    end if;

  elsif old.review_type = 'manager' and old.profile_id = auth.uid() then
    -- Employee acknowledging their manager's submitted review (FR-PERF-06):
    -- the only change this path may ever make is draft submitted ->
    -- acknowledged. Everything else on the row is frozen.
    new.comments := old.comments;
    new.overall_score := old.overall_score;
    if old.status = 'submitted' and new.status = 'acknowledged' then
      -- allowed
    else
      new.status := old.status;
    end if;

  else
    -- Shouldn't be reachable — the update RLS policy below shouldn't have
    -- made the row visible/updatable in the first place — but freeze
    -- everything defensively rather than silently allow a write.
    new.status := old.status;
    new.comments := old.comments;
    new.overall_score := old.overall_score;
    new.submitted_at := old.submitted_at;
  end if;

  return new;
end;
$$;

comment on function public.performance_reviews_guard_update() is
  'Column/transition guard for non-staff updates to performance_reviews — see profiles_guard_self_update (0011) for the same pattern applied to profiles. Staff (org_admin/hr_admin/super_admin) bypass this entirely and can correct any field, same as they can on profiles.';

create trigger performance_reviews_guard_update
  before update on public.performance_reviews
  for each row execute function public.performance_reviews_guard_update();

alter table public.performance_reviews enable row level security;

create policy "performance_reviews_select"
  on public.performance_reviews
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        public.is_org_staff()
        or (review_type = 'self' and profile_id = auth.uid())
        or (review_type = 'manager' and reviewer_id = auth.uid())
        -- FR-PERF-05: the employee sees their manager's review only once
        -- it's no longer a draft — "read-only once manager submits," per
        -- the Extension Guide's exit criteria, not while the manager is
        -- still working on it.
        or (review_type = 'manager' and profile_id = auth.uid() and status <> 'draft')
      )
    )
  );

create policy "performance_reviews_insert"
  on public.performance_reviews
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        public.is_org_staff()
        or (review_type = 'self' and profile_id = auth.uid() and reviewer_id is null and status = 'draft')
        or (
          review_type = 'manager'
          and reviewer_id = auth.uid()
          and public.is_direct_manager(profile_id)
          and status = 'draft'
        )
      )
    )
  );

create policy "performance_reviews_update"
  on public.performance_reviews
  for update
  to authenticated
  using (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        public.is_org_staff()
        or (review_type = 'self' and profile_id = auth.uid())
        or (review_type = 'manager' and reviewer_id = auth.uid())
        or (review_type = 'manager' and profile_id = auth.uid() and status = 'submitted')
      )
    )
  )
  with check (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        public.is_org_staff()
        or (review_type = 'self' and profile_id = auth.uid())
        or (review_type = 'manager' and reviewer_id = auth.uid())
        or (review_type = 'manager' and profile_id = auth.uid())
      )
    )
  );

-- No delete policy — a review is a record of what happened in a cycle;
-- correcting a mistake is an update (staff can edit any field), same
-- reasoning as deductions' is_reversed flag instead of a hard delete.

-- ---------------------------------------------------------------------
-- performance_review_scores — FR-PERF-04. One row per (review, KPI).
-- ---------------------------------------------------------------------
create table public.performance_review_scores (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  review_id        uuid not null references public.performance_reviews (id) on delete cascade,
  kpi_id           uuid not null references public.kpi_definitions (id),
  score            numeric(5, 2),
  comment          text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (review_id, kpi_id)
);

comment on table public.performance_review_scores is
  'FR-PERF-04. organization_id is redundant with performance_reviews.organization_id (reachable via review_id) but carried directly on this row anyway, same convention every other child table in this schema follows (e.g. deductions duplicating employee_id alongside attendance_day_id) so RLS/reporting queries can filter this table without a join.';

create trigger performance_review_scores_set_updated_at
  before update on public.performance_review_scores
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Helper functions used by performance_review_scores' RLS — a score row
-- is editable/visible exactly when its parent performance_reviews row
-- is, so these re-express the reviews policies above as SECURITY DEFINER
-- functions rather than duplicating the boolean logic inline (which
-- would silently drift from the reviews policies over time).
-- ---------------------------------------------------------------------
create or replace function public.performance_review_visible(target_review_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.performance_reviews r
    where r.id = target_review_id
      and (
        public.is_super_admin()
        or (
          r.organization_id = public.current_org_id()
          and (
            public.is_org_staff()
            or (r.review_type = 'self' and r.profile_id = auth.uid())
            or (r.review_type = 'manager' and r.reviewer_id = auth.uid())
            or (r.review_type = 'manager' and r.profile_id = auth.uid() and r.status <> 'draft')
          )
        )
      )
  );
$$;

create or replace function public.performance_review_editable(target_review_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.performance_reviews r
    where r.id = target_review_id
      and (
        public.is_super_admin()
        or (
          r.organization_id = public.current_org_id()
          and (
            public.is_org_staff()
            or (r.review_type = 'self' and r.profile_id = auth.uid() and r.status = 'draft')
            or (r.review_type = 'manager' and r.reviewer_id = auth.uid() and r.status = 'draft')
          )
        )
      )
  );
$$;

comment on function public.performance_review_visible(uuid) is
  'True under the same conditions as performance_reviews_select — used by performance_review_scores so a score is visible whenever its parent review is, without re-deriving the logic.';
comment on function public.performance_review_editable(uuid) is
  'True only while the parent review is still draft and the caller is its owner (self) or reviewer (manager), or the caller is staff — scores are never edited through the acknowledge-only path a review''s own owner has once it is submitted.';

alter table public.performance_review_scores enable row level security;

create policy "performance_review_scores_select"
  on public.performance_review_scores
  for select
  to authenticated
  using (public.is_super_admin() or public.performance_review_visible(review_id));

create policy "performance_review_scores_insert"
  on public.performance_review_scores
  for insert
  to authenticated
  with check (public.is_super_admin() or public.performance_review_editable(review_id));

create policy "performance_review_scores_update"
  on public.performance_review_scores
  for update
  to authenticated
  using (public.is_super_admin() or public.performance_review_editable(review_id))
  with check (public.is_super_admin() or public.performance_review_editable(review_id));

create policy "performance_review_scores_delete"
  on public.performance_review_scores
  for delete
  to authenticated
  using (public.is_super_admin() or public.performance_review_editable(review_id));
  -- Unlike performance_reviews, deleting a single score row while still
  -- draft (e.g. a KPI was scored by mistake) is safe to allow outright —
  -- there's no downstream reference to a score row the way payslips
  -- reference a deduction.
