-- ============================================================================
-- Team standard (2026-12-13): Owner full, Admin review/publish/invite,
-- Member view + review only.
--   * workspace_invites: email-link invites (token stored SHA-256 hashed,
--     7-day expiry, pending/accepted/declined/revoked). Table may already
--     exist in live DB with these columns; every statement is re-runnable.
--   * apply_review: any workspace member may review (was owner/admin).
--     Publishing/team rules are enforced in the API layer.
-- ROLLBACK: code-only; leave table/function in place.
-- ============================================================================

create table if not exists workspace_invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  email        text not null,
  role         text not null default 'member' check (role in ('admin','member')),
  token        text not null,
  status       text not null default 'pending' check (status in ('pending','accepted','declined','revoked')),
  invited_by   uuid references owners(id) on delete set null,
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  created_at   timestamptz not null default now()
);
-- Live repair: workspace_invites may pre-exist with a different schema, so
-- create-if-not-exists above can skip columns the backend uses. Add every
-- column explicitly BEFORE any index/policy references it.
alter table workspace_invites add column if not exists id uuid not null default gen_random_uuid();
alter table workspace_invites add column if not exists workspace_id uuid;
alter table workspace_invites add column if not exists email text not null default '';
alter table workspace_invites add column if not exists role text not null default 'member';
alter table workspace_invites add column if not exists token text not null default '';
alter table workspace_invites add column if not exists status text not null default 'pending';
alter table workspace_invites add column if not exists invited_by uuid;
alter table workspace_invites add column if not exists expires_at timestamptz not null default now();
alter table workspace_invites add column if not exists accepted_at timestamptz;
alter table workspace_invites add column if not exists created_at timestamptz not null default now();

-- Constraints for a pre-existing table, guarded + wrapped like Quizy:
-- legacy rows that would violate one raise a notice, not an abort.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('workspace_invites', 'workspace_invites_pkey', 'primary key (id)'),
      ('workspace_invites', 'workspace_invites_workspace_id_fkey', 'foreign key (workspace_id) references workspaces(id) on delete cascade'),
      ('workspace_invites', 'workspace_invites_invited_by_fkey', 'foreign key (invited_by) references owners(id) on delete set null'),
      ('workspace_invites', 'chk_workspace_invites_role', 'check (role in (''admin'', ''member''))'),
      ('workspace_invites', 'chk_workspace_invites_status', 'check (status in (''pending'', ''accepted'', ''declined'', ''revoked''))')
    ) as t(tbl, con, def)
  loop
    if not exists (
      select 1 from pg_constraint
      where conname = r.con and conrelid = r.tbl::regclass
    ) and not (
      r.def like 'primary key%'
      and exists (select 1 from pg_constraint where conrelid = r.tbl::regclass and contype = 'p')
    ) then
      begin
        execute format('alter table %I add constraint %I %s', r.tbl, r.con, r.def);
      exception when others then
        raise notice 'Invite constraint % not added: %', r.con, sqlerrm;
      end;
    end if;
  end loop;
end $$;

create unique index if not exists idx_invites_token on workspace_invites(token);
create unique index if not exists idx_invites_one_pending
  on workspace_invites(workspace_id, lower(email)) where status = 'pending';
create index if not exists idx_invites_email on workspace_invites(lower(email)) where status = 'pending';

-- apply_review with member reviewing (same function, role check widened).
drop function if exists apply_review(uuid, uuid, text, text, text, numeric, numeric);
create function apply_review(
  p_submission_id uuid,
  p_reviewer_id uuid,
  p_outcome text,
  p_feedback text,
  p_idempotency_key text,
  p_score numeric default null,
  p_max_score numeric default null
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_submission submissions%rowtype;
  v_role text;
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
  v_previous text;
  v_form_title text;
  v_audit_id uuid;
  v_job_id uuid;
begin
  if p_outcome not in ('reviewed','needs_correction','rejected') then
    raise exception 'REVIEW_INVALID_OUTCOME: outcome must be reviewed, needs_correction or rejected';
  end if;
  -- Grading: optional mark, reviewed only, both values or neither,
  -- 0 <= score <= max_score, max_score > 0. Mirrors review.ts.
  if (p_score is null) <> (p_max_score is null) then
    raise exception 'REVIEW_GRADE_INVALID: score and max_score must be given together';
  end if;
  if p_score is not null and (p_outcome <> 'reviewed' or p_max_score <= 0 or p_score < 0 or p_score > p_max_score) then
    raise exception 'REVIEW_GRADE_INVALID: score must be between 0 and max_score on a reviewed submission';
  end if;

  -- D3: feedback is required for rejected AND needs_correction.
  if p_outcome in ('needs_correction','rejected') and v_feedback is null then
    raise exception 'REVIEW_FEEDBACK_REQUIRED: feedback is required for this outcome';
  end if;

  -- Serialize concurrent reviews of the same submission.
  select * into v_submission from submissions where id = p_submission_id for update;
  if not found then
    raise exception 'REVIEW_NOT_FOUND: submission not found';
  end if;

  -- D1: owner/admin only, re-checked inside the transaction.
  select role into v_role
  from workspace_members
  where workspace_id = v_submission.workspace_id and owner_id = p_reviewer_id;
  if v_role is null then
    raise exception 'REVIEW_FORBIDDEN: only workspace members can review submissions';
  end if;

  -- Already decided: an exact idempotent replay returns the original
  -- result (no second audit row, no second email); anything else is a
  -- conflict, including a second reviewer racing the first.
  if v_submission.review_status is not null and v_submission.review_status <> 'pending' then
    if p_idempotency_key is not null
       and v_submission.review_idempotency_key = p_idempotency_key
       and v_submission.reviewed_by = p_reviewer_id
       and v_submission.review_status = p_outcome
       and coalesce(v_submission.review_feedback, '') = coalesce(v_feedback, '')
       and v_submission.score is not distinct from p_score
       and v_submission.max_score is not distinct from p_max_score then
      select id into v_audit_id from audit_logs
      where metadata->>'submission_id' = p_submission_id::text
        and metadata->>'idempotency_key' = p_idempotency_key
      order by created_at desc limit 1;
      select id into v_job_id from notification_jobs where audit_id = v_audit_id;
      return jsonb_build_object(
        'submission', jsonb_build_object(
          'id', v_submission.id,
          'reference_number', v_submission.reference_number,
          'review_status', v_submission.review_status,
          'review_feedback', v_submission.review_feedback,
          'score', v_submission.score,
          'max_score', v_submission.max_score,
          'reviewed_by', v_submission.reviewed_by,
          'reviewed_at', v_submission.reviewed_at
        ),
        'audit_id', v_audit_id,
        'notification_queued', v_job_id is not null,
        'idempotent_replay', true
      );
    end if;
    raise exception 'REVIEW_ALREADY_REVIEWED: this submission has already been reviewed';
  end if;

  -- A submission row exists from the identity step, before the submitter
  -- finishes. Only a completed submission can be decided; reviewing an
  -- in-progress one would email an outcome for work never submitted.
  if v_submission.status <> 'completed' then
    raise exception 'REVIEW_NOT_COMPLETED: this submission is not finished yet';
  end if;

  v_previous := v_submission.review_status; -- 'pending', or NULL for legacy (D2)
  select title into v_form_title from forms where id = v_submission.form_id;

  update submissions
  set review_status = p_outcome,
      review_feedback = v_feedback,
      score = p_score,
      max_score = p_max_score,
      reviewed_by = p_reviewer_id,
      reviewed_at = now(),
      review_idempotency_key = p_idempotency_key
  where id = p_submission_id
  returning * into v_submission;

  insert into audit_logs (workspace_id, actor_type, actor_id, action, metadata)
  values (
    v_submission.workspace_id,
    'owner',
    p_reviewer_id::text,
    'submission.' || p_outcome,
    jsonb_build_object(
      'submission_id', v_submission.id,
      'reference_number', v_submission.reference_number,
      'previous_review_status', v_previous,
      'new_review_status', p_outcome,
      'feedback', v_feedback,
      'score', p_score,
      'max_score', p_max_score,
      'idempotency_key', p_idempotency_key
    )
  )
  returning id into v_audit_id;

  -- D4: no email on the submission -> no job; the audit row above stands.
  if v_submission.submitter_email is not null and btrim(v_submission.submitter_email) <> '' then
    insert into notification_jobs (audit_id, submission_id, workspace_id, kind, recipient_email, payload)
    values (
      v_audit_id,
      v_submission.id,
      v_submission.workspace_id,
      'submission_review',
      btrim(v_submission.submitter_email),
      jsonb_build_object(
        'form_title', v_form_title,
        'reference_number', v_submission.reference_number,
        'outcome', p_outcome,
        'feedback', v_feedback,
        'score', p_score,
        'max_score', p_max_score
      )
    )
    returning id into v_job_id;
  end if;

  return jsonb_build_object(
    'submission', jsonb_build_object(
      'id', v_submission.id,
      'reference_number', v_submission.reference_number,
      'review_status', v_submission.review_status,
      'review_feedback', v_submission.review_feedback,
      'score', v_submission.score,
      'max_score', v_submission.max_score,
      'reviewed_by', v_submission.reviewed_by,
      'reviewed_at', v_submission.reviewed_at
    ),
    'audit_id', v_audit_id,
    'notification_queued', v_job_id is not null,
    'idempotent_replay', false
  );
end;
$$;

-- Function permissions: backend service role only (same pattern as 3E-1).
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'apply_review(uuid, uuid, text, text, text, numeric, numeric)'
  ] loop
    execute format('revoke execute on function %s from public', fn);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon', fn);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke execute on function %s from authenticated', fn);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- RLS repair (live bug 2026-12-13): pre-existing live policies and an
-- accept-invite function referenced m.member_id / m.user_id = auth.uid().
-- Neither column exists: live workspace_members is (id, workspace_id,
-- owner_id, role, invited_at, accepted_at, status, invited_by, joined_at,
-- created_at) and identity is Firebase + owners.id, never Supabase Auth.
-- The backend uses the service role (bypasses RLS) and enforces roles in
-- the API; policies are defense-in-depth only, matching schema.sql.
-- Drop EVERY existing policy on workspace_members + workspace_invites
-- (whatever its name or broken expression) and every overload of the
-- legacy accept function (invite accept lives in the API now), then
-- install system policies based on owner_id via my_workspace_ids.
-- Safe to re-run.
-- ----------------------------------------------------------------------------

-- workspace_members column guards first (view/policies reference them).
alter table workspace_members add column if not exists id uuid not null default gen_random_uuid();
alter table workspace_members add column if not exists workspace_id uuid;
alter table workspace_members add column if not exists owner_id uuid;
alter table workspace_members add column if not exists role text not null default 'member';
alter table workspace_members add column if not exists invited_at timestamptz not null default now();
alter table workspace_members add column if not exists accepted_at timestamptz;
alter table workspace_members add column if not exists status text;
alter table workspace_members add column if not exists invited_by uuid;
alter table workspace_members add column if not exists joined_at timestamptz;
alter table workspace_members add column if not exists created_at timestamptz not null default now();

-- Drop legacy accept function overloads: their bodies reference the
-- non-existent member column and the API never calls them.
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'accept_workspace_invite'
  loop
    execute format('drop function if exists %s cascade', fn.sig);
  end loop;
end $$;

create or replace view my_workspace_ids as
  select workspace_id from workspace_members
  where owner_id = nullif(current_setting('request.owner_id', true), '')::uuid;

alter table workspace_members enable row level security;
alter table workspace_invites enable row level security;

do $$
declare
  pol record;
  tbl text;
begin
  foreach tbl in array array['workspace_members', 'workspace_invites'] loop
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = tbl
    loop
      execute format('drop policy if exists %I on %I', pol.policyname, tbl);
    end loop;
  end loop;
end $$;

create policy members_isolation on workspace_members
  using (workspace_id in (select workspace_id from my_workspace_ids))
  with check (workspace_id in (select workspace_id from my_workspace_ids));

create policy workspace_invites_isolation on workspace_invites
  using (workspace_id in (select workspace_id from my_workspace_ids))
  with check (workspace_id in (select workspace_id from my_workspace_ids));

-- Live notification_jobs pre-dates the Phase 3E-1 shape (create-if-not-exists
-- skipped it), so apply_review's outbox insert needs these columns present.
alter table notification_jobs add column if not exists audit_id uuid;
alter table notification_jobs add column if not exists submission_id uuid;
alter table notification_jobs add column if not exists workspace_id uuid;
alter table notification_jobs add column if not exists recipient_email text;
alter table notification_jobs add column if not exists next_attempt_at timestamptz not null default now();
alter table notification_jobs add column if not exists locked_at timestamptz;
alter table notification_jobs add column if not exists provider_message_id text;
alter table notification_jobs add column if not exists sent_at timestamptz;
create unique index if not exists uq_notification_jobs_audit
  on notification_jobs(audit_id) where audit_id is not null;

-- PostgREST caches the schema; without this the API keeps reporting
-- "column does not exist" for columns this migration just added.
notify pgrst, 'reload schema';
