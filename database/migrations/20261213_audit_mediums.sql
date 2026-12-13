-- Audit mediums: submitter token + transactional field/question replacement.
-- Additive and re-runnable. Apply live in Supabase SQL Editor.

alter table public.submissions add column if not exists submitter_token_hash text;
comment on column public.submissions.submitter_token_hash is
  'SHA-256 of the one-time submitter token returned at creation. Null = legacy in-flight submission.';

-- Replace a form's fields in ONE transaction, preserving existing field ids
-- matched by position so submission_values / submission_files are never
-- cascade-deleted. A field that already has answers/files can be relabelled
-- in place but cannot be removed or change type.
create or replace function public.replace_form_fields(p_form_id uuid, p_fields jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_field jsonb;
  v_existing public.form_fields%rowtype;
  v_positions integer[] := '{}';
begin
  perform 1 from public.forms where id = p_form_id for update;
  if not found then raise exception 'FORM_NOT_FOUND'; end if;
  if jsonb_typeof(p_fields) <> 'array' or jsonb_array_length(p_fields) = 0 then
    raise exception 'FORM_FIELDS_EMPTY';
  end if;

  for v_field in select value from jsonb_array_elements(p_fields) loop
    v_positions := v_positions || (v_field->>'position')::integer;
    select * into v_existing from public.form_fields
      where form_id = p_form_id and position = (v_field->>'position')::integer;
    if found then
      if v_existing.field_type <> v_field->>'field_type' and (
        exists (select 1 from public.submission_values where field_id = v_existing.id)
        or exists (select 1 from public.submission_files where field_id = v_existing.id)
      ) then
        raise exception 'FORM_FIELD_IN_USE';
      end if;
      update public.form_fields set
        field_type = v_field->>'field_type',
        label = v_field->>'label',
        placeholder = nullif(v_field->>'placeholder',''),
        help_text = nullif(v_field->>'help_text',''),
        description = nullif(v_field->>'description',''),
        is_required = coalesce((v_field->>'is_required')::boolean, false),
        validation = coalesce(v_field->'validation', '{}'::jsonb),
        options = coalesce(v_field->'options', '[]'::jsonb)
      where id = v_existing.id;
    else
      insert into public.form_fields
        (form_id, field_type, label, placeholder, help_text, description, is_required, validation, options, position)
      values (
        p_form_id, v_field->>'field_type', v_field->>'label',
        nullif(v_field->>'placeholder',''), nullif(v_field->>'help_text',''),
        nullif(v_field->>'description',''),
        coalesce((v_field->>'is_required')::boolean, false),
        coalesce(v_field->'validation', '{}'::jsonb),
        coalesce(v_field->'options', '[]'::jsonb),
        (v_field->>'position')::integer
      );
    end if;
  end loop;

  -- Removed positions: refuse if answers/files would be destroyed.
  if exists (
    select 1 from public.form_fields f
    where f.form_id = p_form_id and not (f.position = any(v_positions))
      and (exists (select 1 from public.submission_values v where v.field_id = f.id)
        or exists (select 1 from public.submission_files sf where sf.field_id = f.id))
  ) then
    raise exception 'FORM_FIELD_IN_USE';
  end if;
  delete from public.form_fields
    where form_id = p_form_id and not (position = any(v_positions));
end;
$$;

-- Replace a DRAFT quiz's questions in ONE transaction. Published quizzes and
-- quizzes with attempts are locked inside the transaction too.
create or replace function public.replace_quiz_questions(p_quiz_id uuid, p_questions jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select status into v_status from public.quizzes where id = p_quiz_id for update;
  if not found then raise exception 'QUIZ_NOT_FOUND'; end if;
  if v_status <> 'draft' then raise exception 'QUIZ_LOCKED'; end if;
  if exists (select 1 from public.quiz_attempts where quiz_id = p_quiz_id) then
    raise exception 'QUIZ_LOCKED';
  end if;
  delete from public.quiz_questions where quiz_id = p_quiz_id;
  insert into public.quiz_questions
    (quiz_id, position, question, question_type, options, correct_index, difficulty, marks, explanation, source_ref, source)
  select p_quiz_id,
    (q->>'position')::integer, q->>'question', q->>'question_type',
    q->'options', (q->>'correct_index')::integer, q->>'difficulty',
    coalesce((q->>'marks')::numeric, 1),
    nullif(q->>'explanation',''), nullif(q->>'source_ref',''), q->>'source'
  from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) as q;
end;
$$;

revoke all on function public.replace_form_fields(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.replace_quiz_questions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_form_fields(uuid, jsonb) to service_role;
grant execute on function public.replace_quiz_questions(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
