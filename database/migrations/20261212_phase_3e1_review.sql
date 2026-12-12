-- ============================================================================
-- Submitiv Phase 3E-1 — review workflow, notification outbox, file-race fix
--
-- Apply AFTER database/schema.sql (the base schema). Safe to re-run:
-- columns/tables/indexes use IF NOT EXISTS, the check constraint and the
-- function grants are guarded, policies are dropped before re-creation,
-- and functions are dropped before re-creation so a changed return type
-- can never break a re-run.
--
-- Decisions implemented (approved 2026-12-12):
--   D1  Only workspace owner/admin roles may review.
--   D2  Legacy rows keep review_status NULL and can be reviewed directly
--       to an outcome; only NEW submissions default to 'pending'.
--   D3  Feedback is REQUIRED for 'rejected' and 'needs_correction'.
--   D4  No submitter email -> no notification job; the audit row is
--       still written.
--   D5  Dispatcher is a protected cron endpoint in the existing backend
--       (claim_notification_jobs below is its claim step).
--   D6  File-race closure: unique index on submission_files.storage_path
--       + register_submission_file() atomic count/insert/accounting.
--   D8  Notification jobs dead-letter at ~12 hours, inside Resend's
--       24-hour idempotency-key window.
--
-- PREFLIGHT (run before applying to any database with real files):
--   select storage_path, count(*) from submission_files
--   group by storage_path having count(*) > 1;
-- If that returns rows, resolve the duplicates deliberately first — the
-- unique index below will (correctly) refuse to build until they are gone.
-- Nothing in this migration deletes or rewrites existing submissions.
--
-- ROLLBACK: code-only. Deploy the pre-3E-1 backend/frontend; the additive
-- columns, outbox table and functions are ignored by the old code and all
-- review/audit/job data stays intact. Schema removal is never part of a
-- release rollback: export review columns + notification_jobs + related
-- audit_logs first, rename to deprecated_*, hold, and drop only with the
-- founder's explicit approval. No silent DROP of review data.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Review columns on submissions (additive; legacy status untouched)
-- ----------------------------------------------------------------------------
alter table submissions add column if not exists review_status text;
alter table submissions add column if not exists review_feedback text;
alter table submissions add column if not exists reviewed_by uuid references owners(id) on delete set null;
alter table submissions add column if not exists reviewed_at timestamptz;
-- Client-supplied idempotency key for the review action: a double-tap or
-- network retry with the same key returns the original result instead of
-- applying twice or emailing twice. Scoped to the submission row (the
-- apply_review row lock serializes it), so no global uniqueness is needed.
alter table submissions add column if not exists review_idempotency_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_submissions_review_status'
  ) then
    alter table submissions
      add constraint chk_submissions_review_status
      check (review_status is null
             or review_status in ('pending','reviewed','needs_correction','rejected'));
  end if;
end $$;

-- Only NEW rows default to 'pending'. Existing rows keep NULL, which means
-- "submitted before the review era" — shown without a review badge and
-- excluded from the pending queue, but still directly reviewable (D2).
alter table submissions alter column review_status set default 'pending';

-- Review queue / filter lookups are always scoped to one form.
create index if not exists idx_submissions_form_review
  on submissions(form_id, review_status, submitted_at desc);

-- Per-submission review history reads filter audit_logs by metadata.
create index if not exists idx_audit_submission
  on audit_logs ((metadata->>'submission_id'), created_at desc);

-- ----------------------------------------------------------------------------
-- 2. Notification outbox (transactional: written in the same transaction
--    as the review + audit row, sent later by the cron dispatcher)
-- ----------------------------------------------------------------------------
create table if not exists notification_jobs (
  id                  uuid primary key default gen_random_uuid(),
  audit_id            uuid not null unique references audit_logs(id) on delete cascade,
  submission_id       uuid not null references submissions(id) on delete cascade,
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  kind                text not null check (kind in ('submission_review')),
  recipient_email     text not null,
  -- Rendered at send time. Contains form title, reference, outcome and
  -- feedback snapshot only — never file links or storage paths.
  payload             jsonb not null default '{}'::jsonb,
  status              text not null default 'pending'
                        check (status in ('pending','processing','sent','failed','dead_letter')),
  attempts            integer not null default 0,
  next_attempt_at     timestamptz not null default now(),
  locked_at           timestamptz,
  provider_message_id text,
  last_error          text,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz
);

create index if not exists idx_notification_jobs_due
  on notification_jobs(status, next_attempt_at, created_at);
create index if not exists idx_notification_jobs_submission
  on notification_jobs(submission_id, created_at desc);

alter table notification_jobs enable row level security;
drop policy if exists notification_jobs_isolation on notification_jobs;
create policy notification_jobs_isolation on notification_jobs
  using (workspace_id in (select workspace_id from my_workspace_ids));

-- ----------------------------------------------------------------------------
-- 3. File-race closure (D6): one storage object can be registered once,
--    ever, at the database level.
-- ----------------------------------------------------------------------------
create unique index if not exists uq_submission_files_storage_path
  on submission_files(storage_path);

-- ----------------------------------------------------------------------------
-- 4. apply_review — one transaction: authorize, transition, audit, outbox.
--    The API authenticates the Firebase token and checks owner/admin
--    BEFORE calling this; the role check is repeated inside so a future
--    caller bug cannot silently skip authorization (defense in depth).
--    Error messages carry stable REVIEW_* codes the API maps to HTTP.
-- ----------------------------------------------------------------------------
drop function if exists apply_review(uuid, uuid, text, text, text);
create function apply_review(
  p_submission_id uuid,
  p_reviewer_id uuid,
  p_outcome text,
  p_feedback text,
  p_idempotency_key text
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
  if v_role is null or v_role not in ('owner','admin') then
    raise exception 'REVIEW_FORBIDDEN: only workspace owners and admins can review submissions';
  end if;

  -- Already decided: an exact idempotent replay returns the original
  -- result (no second audit row, no second email); anything else is a
  -- conflict, including a second reviewer racing the first.
  if v_submission.review_status is not null and v_submission.review_status <> 'pending' then
    if p_idempotency_key is not null
       and v_submission.review_idempotency_key = p_idempotency_key
       and v_submission.reviewed_by = p_reviewer_id
       and v_submission.review_status = p_outcome
       and coalesce(v_submission.review_feedback, '') = coalesce(v_feedback, '') then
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
        'feedback', v_feedback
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
      'reviewed_by', v_submission.reviewed_by,
      'reviewed_at', v_submission.reviewed_at
    ),
    'audit_id', v_audit_id,
    'notification_queued', v_job_id is not null,
    'idempotent_replay', false
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. register_submission_file — atomic count + insert + storage accounting
--    (D6). The API still verifies deadline, path ownership, field ownership
--    and real storage metadata BEFORE calling this; the checks repeated
--    here make the function safe even if a future caller forgets one.
--    Cross-system honesty: Storage and Postgres cannot commit together,
--    so an object deleted between the API's storage check and this call
--    can still leave a row pointing at nothing. That window is unchanged
--    and belongs to the future orphan-reconciliation job, not this fix.
-- ----------------------------------------------------------------------------
drop function if exists register_submission_file(uuid, uuid, text, text, text, bigint, integer);
create function register_submission_file(
  p_submission_id uuid,
  p_field_id uuid,
  p_storage_path text,
  p_original_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_max_files integer
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_submission submissions%rowtype;
  v_existing submission_files%rowtype;
  v_file submission_files%rowtype;
  v_count integer;
  v_prefix text;
begin
  -- Locking the parent row serializes all registrations for this
  -- submission, which makes the max-files count below authoritative.
  select * into v_submission from submissions where id = p_submission_id for update;
  if not found then
    raise exception 'FILE_SUBMISSION_NOT_FOUND: submission not found';
  end if;

  v_prefix := v_submission.workspace_id::text || '/' || v_submission.form_id::text
              || '/' || v_submission.id::text || '/';
  if not starts_with(p_storage_path, v_prefix)
     or position('%' in p_storage_path) > 0
     or position(chr(92) in p_storage_path) > 0 then
    raise exception 'FILE_INVALID_PATH: path is outside this submission folder';
  end if;

  if p_field_id is not null and not exists (
    select 1 from form_fields where id = p_field_id and form_id = v_submission.form_id
  ) then
    raise exception 'FILE_FIELD_MISMATCH: field does not belong to this form';
  end if;

  -- Idempotent re-registration of the same object returns the first row.
  select * into v_existing from submission_files where storage_path = p_storage_path;
  if found then
    if v_existing.submission_id <> p_submission_id then
      raise exception 'FILE_PATH_CONFLICT: path is already registered to another submission';
    end if;
    return jsonb_build_object('file', to_jsonb(v_existing), 'inserted', false);
  end if;

  select count(*) into v_count from submission_files where submission_id = p_submission_id;
  if v_count >= p_max_files then
    raise exception 'FILE_LIMIT_REACHED: maximum files reached for this submission';
  end if;

  insert into submission_files (submission_id, field_id, storage_path, original_name, mime_type, size_bytes)
  values (p_submission_id, p_field_id, p_storage_path, p_original_name, p_mime_type, p_size_bytes)
  on conflict (storage_path) do nothing
  returning * into v_file;

  if v_file.id is null then
    -- Lost a same-path race against another submission's lock domain;
    -- return the winner's row if it is ours, conflict otherwise.
    select * into v_existing from submission_files where storage_path = p_storage_path;
    if v_existing.submission_id <> p_submission_id then
      raise exception 'FILE_PATH_CONFLICT: path is already registered to another submission';
    end if;
    return jsonb_build_object('file', to_jsonb(v_existing), 'inserted', false);
  end if;

  -- Accounting moves only when a row was actually inserted, in the same
  -- transaction — a failed call can no longer leave an uncounted file.
  update workspaces
  set storage_used_bytes = greatest(0, storage_used_bytes + p_size_bytes)
  where id = v_submission.workspace_id;

  return jsonb_build_object('file', to_jsonb(v_file), 'inserted', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. claim_notification_jobs — dispatcher claim step (D5/D8).
--    Dead-letters anything older than ~12 hours first (inside Resend's
--    24h idempotency window), reclaims crashed 'processing' jobs older
--    than 10 minutes, then claims a due batch with SKIP LOCKED so two
--    dispatcher runs can never claim the same job.
-- ----------------------------------------------------------------------------
drop function if exists claim_notification_jobs(integer);
create function claim_notification_jobs(p_limit integer default 20)
returns setof notification_jobs
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update notification_jobs
  set status = 'dead_letter',
      locked_at = null,
      last_error = coalesce(last_error, 'Dead-lettered: older than 12 hours without successful delivery')
  where status in ('pending','processing')
    and created_at <= now() - interval '12 hours';

  update notification_jobs
  set status = 'pending', locked_at = null, next_attempt_at = now()
  where status = 'processing'
    and locked_at is not null
    and locked_at <= now() - interval '10 minutes';

  return query
  with next_jobs as (
    select id from notification_jobs
    where status = 'pending' and next_attempt_at <= now()
    order by created_at
    for update skip locked
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  update notification_jobs j
  set status = 'processing', locked_at = now(), attempts = j.attempts + 1
  from next_jobs
  where j.id = next_jobs.id
  returning j.*;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Function permissions: backend service role only. Guarded so the
--    migration also runs on a plain Postgres without Supabase roles.
-- ----------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'apply_review(uuid, uuid, text, text, text)',
    'register_submission_file(uuid, uuid, text, text, text, bigint, integer)',
    'claim_notification_jobs(integer)'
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
