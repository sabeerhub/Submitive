-- ============================================================================
-- Submitiv tracking + grading (Sabeer's follow-up idea, 2026-12-12)
--
-- Apply AFTER database/schema.sql AND
-- database/migrations/20261212_phase_3e1_review.sql. Safe to re-run:
-- columns/indexes use IF NOT EXISTS, constraints are guarded, and
-- apply_review is dropped before re-creation.
--
-- What this adds, all additive:
--   * forms.identity_mode — the lecturer's choice of how students identify
--     themselves and later track: 'email', 'registration', or
--     'email_or_registration' (default, so existing forms keep working).
--   * submissions.submitter_registration_number — first-class, like
--     submitter_email, so tracking never digs through submission_values.
--   * submissions.score / max_score — optional mark set at review time.
--     Both or neither; 0 <= score <= max_score; max_score > 0. Shown to
--     the student only once review_status = 'reviewed'.
--   * apply_review gains p_score/p_max_score (same transaction: decision +
--     mark + audit + notification outbox). The old 5-arg function is
--     dropped so there is exactly one review path.
--   * New references are SUB-XXXX-XXXX (app-generated, crypto-random,
--     unambiguous alphabet). reference_number was already UNIQUE; the API
--     retries on a unique-constraint collision, so uniqueness is
--     guaranteed by the database, not by luck — even at 600-submission
--     class scale. Legacy STV-YYYY-NNNNNNN references are untouched and
--     keep working in tracking lookup.
--
-- ROLLBACK: code-only. Deploy the previous backend/frontend; the additive
-- columns are ignored by old code and no data is lost. Note the previous
-- backend calls the 5-arg apply_review, so a code rollback must also
-- re-apply the Phase 3E-1 migration to restore that function signature.
-- Schema removal is never part of a release rollback.
-- ============================================================================

alter table forms add column if not exists identity_mode text not null default 'email_or_registration';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'chk_forms_identity_mode') then
    alter table forms
      add constraint chk_forms_identity_mode
      check (identity_mode in ('email','registration','email_or_registration'));
  end if;
end $$;

alter table submissions add column if not exists submitter_registration_number text;
alter table submissions add column if not exists score numeric;
alter table submissions add column if not exists max_score numeric;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'chk_submissions_grade') then
    alter table submissions
      add constraint chk_submissions_grade
      check (
        (score is null and max_score is null)
        or (score is not null and max_score is not null
            and max_score > 0 and score >= 0 and score <= max_score)
      );
  end if;
end $$;

-- Tracking lookup is by reference (already UNIQUE) + identity comparison in
-- the API; these support lecturer search by registration number.
create index if not exists idx_submissions_registration
  on submissions(upper(submitter_registration_number))
  where submitter_registration_number is not null;

-- ----------------------------------------------------------------------------
-- apply_review with grading — replaces the Phase 3E-1 function. Same
-- guarantees: owner/admin re-checked inside, completed-only, feedback
-- required for rejected/needs_correction, idempotent replay, audit always,
-- outbox only with an email. Adds the mark to all of them atomically.
-- ----------------------------------------------------------------------------
drop function if exists apply_review(uuid, uuid, text, text, text);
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
