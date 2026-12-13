-- ============================================================================
-- Quizy column repair (2026-12-13, live incident).
--
-- Live still failed after 20261213_quiz_generator.sql reported success:
--   POST /api/quiz: Could not find the 'course_title' column of 'quizzes'
--   in the schema cache
-- (earlier: course_code, then workspace_id — one missing column at a time).
--
-- Audit result: every backend-used column already has an
-- add-column-if-not-exists guard in 20261213_quiz_generator.sql, including
-- course_title. So the live apply either ran an older/truncated copy or the
-- PostgREST schema cache never picked the columns up. The live direct fix
-- added the 24 columns that were actually missing live and relaxed legacy
-- NOT NULL columns the current backend no longer writes (quizzes.user_id,
-- quiz_questions.prompt, quiz_questions.correct_answer,
-- quiz_attempts.user_id). This file is the unmistakable re-apply matching
-- that live fix: public-qualified column guards for every column the
-- backend inserts/updates/selects/filters on (all 24 live-added columns
-- included), the same guarded legacy NOT NULL relaxations, then a schema
-- reload. Safe to re-run; no table or column is dropped or rewritten.
--
-- Columns audited from backend/src/routes/quiz.ts (insert/update/select/
-- eq/order/is/in + row property access), backend/src/services/quiz.ts
-- (StoredQuestion, gradeAttempt rows, quizWindowState/quizClosedForRevision)
-- and backend/src/routes/workspaces.ts (analytics live-quiz count):
--   quizzes        15 columns
--   quiz_questions 13 columns
--   quiz_attempts  14 columns
--   quiz_answers    6 columns
-- Pinned by backend/tests/migrationContract.test.ts.
-- ============================================================================

-- Standalone safety: if a table is somehow absent, create the shell so the
-- guards below can run (full constraints/RLS live in the generator file).
create table if not exists public.quizzes (id uuid primary key default gen_random_uuid());
create table if not exists public.quiz_questions (id uuid primary key default gen_random_uuid());
create table if not exists public.quiz_attempts (id uuid primary key default gen_random_uuid());
create table if not exists public.quiz_answers (id uuid primary key default gen_random_uuid());

-- quizzes: insert (workspace_id, created_by, title, course_code,
-- course_title, start_window_minutes, duration_minutes, opens_at, status),
-- update (title, course_code, course_title, start_window_minutes,
-- duration_minutes, opens_at, updated_at / status, slug, opens_at,
-- published_at, updated_at / status, closed_at, updated_at),
-- select * + eq(id/slug/workspace_id/status), order(created_at).
alter table public.quizzes add column if not exists id uuid not null default gen_random_uuid();
alter table public.quizzes add column if not exists workspace_id uuid;
alter table public.quizzes add column if not exists created_by uuid;
alter table public.quizzes add column if not exists title text not null default '';
alter table public.quizzes add column if not exists course_code text;
alter table public.quizzes add column if not exists course_title text;
alter table public.quizzes add column if not exists slug text;
alter table public.quizzes add column if not exists status text not null default 'draft';
alter table public.quizzes add column if not exists opens_at timestamptz;
alter table public.quizzes add column if not exists start_window_minutes integer not null default 10;
alter table public.quizzes add column if not exists duration_minutes integer not null default 20;
alter table public.quizzes add column if not exists created_at timestamptz not null default now();
alter table public.quizzes add column if not exists updated_at timestamptz not null default now();
alter table public.quizzes add column if not exists published_at timestamptz;
alter table public.quizzes add column if not exists closed_at timestamptz;

-- quiz_questions: insert (quiz_id, position, question, question_type,
-- options, correct_index, difficulty, marks, explanation, source_ref,
-- source), select (id, question, question_type, options, correct_index,
-- difficulty, marks, explanation, source_ref, source, position / quiz_id),
-- eq/in(quiz_id), order(position), delete eq(quiz_id).
alter table public.quiz_questions add column if not exists id uuid not null default gen_random_uuid();
alter table public.quiz_questions add column if not exists quiz_id uuid;
alter table public.quiz_questions add column if not exists position integer not null default 0;
alter table public.quiz_questions add column if not exists question text not null default '';
alter table public.quiz_questions add column if not exists question_type text not null default 'mcq';
alter table public.quiz_questions add column if not exists options jsonb not null default '[]'::jsonb;
alter table public.quiz_questions add column if not exists correct_index integer not null default 0;
alter table public.quiz_questions add column if not exists difficulty text not null default 'medium';
alter table public.quiz_questions add column if not exists marks numeric not null default 1;
alter table public.quiz_questions add column if not exists explanation text;
alter table public.quiz_questions add column if not exists source_ref text;
alter table public.quiz_questions add column if not exists source text not null default 'manual';
alter table public.quiz_questions add column if not exists created_at timestamptz not null default now();

-- quiz_attempts: insert (quiz_id, registration_number,
-- registration_normalized, token_hash, question_order, option_order,
-- started_at, expires_at), update (score, total_marks, tab_switches,
-- submitted_at / tab_switches / saved_answers), select (id,
-- registration_number, score, total_marks, tab_switches, started_at,
-- submitted_at / quiz_id, submitted_at / *), eq(id/quiz_id/
-- registration_normalized), is(submitted_at), order(registration_number).
alter table public.quiz_attempts add column if not exists id uuid not null default gen_random_uuid();
alter table public.quiz_attempts add column if not exists quiz_id uuid;
alter table public.quiz_attempts add column if not exists registration_number text not null default '';
alter table public.quiz_attempts add column if not exists registration_normalized text not null default '';
alter table public.quiz_attempts add column if not exists token_hash text not null default '';
alter table public.quiz_attempts add column if not exists question_order jsonb not null default '[]'::jsonb;
alter table public.quiz_attempts add column if not exists option_order jsonb not null default '{}'::jsonb;
alter table public.quiz_attempts add column if not exists tab_switches integer not null default 0;
alter table public.quiz_attempts add column if not exists saved_answers jsonb not null default '{}'::jsonb;
alter table public.quiz_attempts add column if not exists score numeric;
alter table public.quiz_attempts add column if not exists total_marks numeric;
alter table public.quiz_attempts add column if not exists started_at timestamptz not null default now();
alter table public.quiz_attempts add column if not exists expires_at timestamptz not null default now();
alter table public.quiz_attempts add column if not exists submitted_at timestamptz;

-- quiz_answers: insert (attempt_id + gradeAttempt rows question_id,
-- selected_index, is_correct, marks_awarded), select (question_id,
-- selected_index, is_correct), eq(attempt_id).
alter table public.quiz_answers add column if not exists id uuid not null default gen_random_uuid();
alter table public.quiz_answers add column if not exists attempt_id uuid;
alter table public.quiz_answers add column if not exists question_id uuid;
alter table public.quiz_answers add column if not exists selected_index integer;
alter table public.quiz_answers add column if not exists is_correct boolean not null default false;
alter table public.quiz_answers add column if not exists marks_awarded numeric not null default 0;

-- Legacy pre-Quizy tables carried NOT NULL columns the current backend
-- never writes, so inserts failed even once every new column existed.
-- Match the live direct fix: drop NOT NULL only where the legacy column
-- still exists and is still NOT NULL (guarded, safe to re-run, and a
-- no-op on fresh schemas that never had these columns).
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'quizzes'
      and column_name = 'user_id' and is_nullable = 'NO'
  ) then
    execute 'alter table public.quizzes alter column user_id drop not null';
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'quiz_questions'
      and column_name = 'prompt' and is_nullable = 'NO'
  ) then
    execute 'alter table public.quiz_questions alter column prompt drop not null';
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'quiz_questions'
      and column_name = 'correct_answer' and is_nullable = 'NO'
  ) then
    execute 'alter table public.quiz_questions alter column correct_answer drop not null';
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'quiz_attempts'
      and column_name = 'user_id' and is_nullable = 'NO'
  ) then
    execute 'alter table public.quiz_attempts alter column user_id drop not null';
  end if;
end $$;

-- The exact live failure was a schema-cache miss; force PostgREST to
-- reload so the API sees every column above immediately.
notify pgrst, 'reload schema';
