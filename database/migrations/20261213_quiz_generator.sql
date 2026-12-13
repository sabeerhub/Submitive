-- ============================================================================
-- Submitiv Quiz Generator (Sabeer's idea, 2026-12-13) — replaces Templates.
--
-- Apply AFTER database/schema.sql and the 20261212 migrations, in filename
-- order. Safe to re-run (IF NOT EXISTS everywhere). Additive only: four new
-- tables, nothing existing is altered.
--
--   quizzes        one quiz in a workspace; draft -> published -> closed.
--                  opens_at + start_window_minutes = the window in which a
--                  student may START; duration_minutes = time per attempt.
--                  Both are enforced by the server clock, never the phone.
--   quiz_questions lecturer-approved questions. correct_index lives ONLY
--                  here and in the backend — it is never sent to a student
--                  browser; grading happens on the server.
--   quiz_attempts  one attempt per registration number per quiz (unique
--                  constraint below, not just app code). question_order /
--                  option_order store the per-student shuffle so the server
--                  can grade the exact paper that student saw.
--                  tab_switches is the integrity log count the lecturer sees.
--   quiz_answers   the student's chosen option per question + server mark.
--
-- ROLLBACK: code-only. Deploy the previous backend/frontend; these additive
-- tables are ignored by old code and no data is lost.
-- ============================================================================

create table if not exists quizzes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_by uuid references owners(id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  course_code text check (course_code is null or char_length(course_code) <= 40),
  course_title text check (course_title is null or char_length(course_title) <= 200),
  slug text unique,
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  opens_at timestamptz,
  start_window_minutes integer not null default 10 check (start_window_minutes between 1 and 10080),
  duration_minutes integer not null default 20 check (duration_minutes between 1 and 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  closed_at timestamptz
);

create index if not exists quizzes_workspace_idx on quizzes (workspace_id, created_at desc);

create table if not exists quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes(id) on delete cascade,
  position integer not null default 0,
  question text not null check (char_length(question) between 1 and 2000),
  -- MCQ (4 options) or True/False (2 options). No short answer in v1:
  -- both types grade instantly and exactly on the server.
  question_type text not null default 'mcq' check (question_type in ('mcq', 'true_false')),
  options jsonb not null check (
    jsonb_typeof(options) = 'array'
    and ((question_type = 'mcq' and jsonb_array_length(options) = 4)
      or (question_type = 'true_false' and jsonb_array_length(options) = 2))
  ),
  correct_index integer not null check (correct_index between 0 and 3),
  -- Difficulty mix (easy/medium/hard) but EQUAL marks: every question is
  -- worth 1, no negative marking. The column stays for reporting only.
  difficulty text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),
  marks numeric not null default 1 check (marks = 1),
  explanation text check (explanation is null or char_length(explanation) <= 2000),
  source_ref text check (source_ref is null or char_length(source_ref) <= 200),
  source text not null default 'manual' check (source in ('manual', 'ai', 'pasted')),
  created_at timestamptz not null default now()
);

create index if not exists quiz_questions_quiz_idx on quiz_questions (quiz_id, position);

create table if not exists quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes(id) on delete cascade,
  -- Registration number ONLY (Sabeer's decision): no name, no account.
  registration_number text not null check (char_length(registration_number) between 1 and 100),
  registration_normalized text not null,
  token_hash text not null,
  question_order jsonb not null default '[]'::jsonb,
  option_order jsonb not null default '{}'::jsonb,
  tab_switches integer not null default 0 check (tab_switches >= 0),
  -- Autosaved displayed answers {question_id: selected_position} so a
  -- network cut never loses work; resume returns them inside the timer.
  saved_answers jsonb not null default '{}'::jsonb,
  score numeric,
  total_marks numeric,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  -- One attempt per registration number per quiz, guaranteed by the
  -- database even if two phones tap Start in the same second.
  unique (quiz_id, registration_normalized)
);

create index if not exists quiz_attempts_quiz_idx on quiz_attempts (quiz_id, submitted_at);

create table if not exists quiz_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references quiz_attempts(id) on delete cascade,
  question_id uuid not null references quiz_questions(id) on delete cascade,
  selected_index integer check (selected_index is null or selected_index between 0 and 3),
  is_correct boolean not null default false,
  marks_awarded numeric not null default 0 check (marks_awarded >= 0),
  unique (attempt_id, question_id)
);

create index if not exists quiz_answers_attempt_idx on quiz_answers (attempt_id);

-- Safe re-run / partial-apply guards (additive only).
alter table quizzes add column if not exists closed_at timestamptz;
alter table quiz_questions add column if not exists question_type text not null default 'mcq';
alter table quiz_questions add column if not exists difficulty text not null default 'medium';
alter table quiz_questions add column if not exists explanation text;
alter table quiz_questions add column if not exists source_ref text;
alter table quiz_attempts add column if not exists saved_answers jsonb not null default '{}'::jsonb;

-- RLS defense-in-depth, same system pattern as schema.sql: backend service
-- role bypasses RLS and enforces owner/admin in the API; identity is
-- Firebase + owners.id, never auth.uid(). Drop any stray policies first so
-- re-running over a partial/broken apply cannot fail on policy names.
create or replace view my_workspace_ids as
  select workspace_id from workspace_members
  where owner_id = nullif(current_setting('request.owner_id', true), '')::uuid;

do $$
declare
  pol record;
  tbl text;
begin
  foreach tbl in array array['quizzes','quiz_questions','quiz_attempts','quiz_answers'] loop
    execute format('alter table %I enable row level security', tbl);
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = tbl
    loop
      execute format('drop policy if exists %I on %I', pol.policyname, tbl);
    end loop;
  end loop;
end $$;

create policy quizzes_isolation on quizzes
  using (workspace_id in (select workspace_id from my_workspace_ids))
  with check (workspace_id in (select workspace_id from my_workspace_ids));
create policy quiz_questions_isolation on quiz_questions
  using (quiz_id in (select id from quizzes where workspace_id in (select workspace_id from my_workspace_ids)))
  with check (quiz_id in (select id from quizzes where workspace_id in (select workspace_id from my_workspace_ids)));
create policy quiz_attempts_isolation on quiz_attempts
  using (quiz_id in (select id from quizzes where workspace_id in (select workspace_id from my_workspace_ids)))
  with check (quiz_id in (select id from quizzes where workspace_id in (select workspace_id from my_workspace_ids)));
create policy quiz_answers_isolation on quiz_answers
  using (attempt_id in (select a.id from quiz_attempts a join quizzes q on q.id = a.quiz_id where q.workspace_id in (select workspace_id from my_workspace_ids)))
  with check (attempt_id in (select a.id from quiz_attempts a join quizzes q on q.id = a.quiz_id where q.workspace_id in (select workspace_id from my_workspace_ids)));
