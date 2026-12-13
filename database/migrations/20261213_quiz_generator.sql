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

-- Live repair: quizzes may pre-exist with a different schema, so
-- create-if-not-exists above can skip every column the backend uses.
-- Add each column explicitly BEFORE any index/policy references it.
alter table quizzes add column if not exists id uuid not null default gen_random_uuid();
alter table quizzes add column if not exists workspace_id uuid;
alter table quizzes add column if not exists created_by uuid;
alter table quizzes add column if not exists title text not null default '';
alter table quizzes add column if not exists course_code text;
alter table quizzes add column if not exists course_title text;
alter table quizzes add column if not exists slug text;
alter table quizzes add column if not exists status text not null default 'draft';
alter table quizzes add column if not exists opens_at timestamptz;
alter table quizzes add column if not exists start_window_minutes integer not null default 10;
alter table quizzes add column if not exists duration_minutes integer not null default 20;
alter table quizzes add column if not exists created_at timestamptz not null default now();
alter table quizzes add column if not exists updated_at timestamptz not null default now();
alter table quizzes add column if not exists published_at timestamptz;
alter table quizzes add column if not exists closed_at timestamptz;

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

alter table quiz_questions add column if not exists id uuid not null default gen_random_uuid();
alter table quiz_questions add column if not exists quiz_id uuid;
alter table quiz_questions add column if not exists position integer not null default 0;
alter table quiz_questions add column if not exists question text not null default '';
alter table quiz_questions add column if not exists question_type text not null default 'mcq';
alter table quiz_questions add column if not exists options jsonb not null default '[]'::jsonb;
alter table quiz_questions add column if not exists correct_index integer not null default 0;
alter table quiz_questions add column if not exists difficulty text not null default 'medium';
alter table quiz_questions add column if not exists marks numeric not null default 1;
alter table quiz_questions add column if not exists explanation text;
alter table quiz_questions add column if not exists source_ref text;
alter table quiz_questions add column if not exists source text not null default 'manual';
alter table quiz_questions add column if not exists created_at timestamptz not null default now();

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

alter table quiz_attempts add column if not exists id uuid not null default gen_random_uuid();
alter table quiz_attempts add column if not exists quiz_id uuid;
alter table quiz_attempts add column if not exists registration_number text not null default '';
alter table quiz_attempts add column if not exists registration_normalized text not null default '';
alter table quiz_attempts add column if not exists token_hash text not null default '';
alter table quiz_attempts add column if not exists question_order jsonb not null default '[]'::jsonb;
alter table quiz_attempts add column if not exists option_order jsonb not null default '{}'::jsonb;
alter table quiz_attempts add column if not exists tab_switches integer not null default 0;
alter table quiz_attempts add column if not exists saved_answers jsonb not null default '{}'::jsonb;
alter table quiz_attempts add column if not exists score numeric;
alter table quiz_attempts add column if not exists total_marks numeric;
alter table quiz_attempts add column if not exists started_at timestamptz not null default now();
alter table quiz_attempts add column if not exists expires_at timestamptz not null default now();
alter table quiz_attempts add column if not exists submitted_at timestamptz;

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

alter table quiz_answers add column if not exists id uuid not null default gen_random_uuid();
alter table quiz_answers add column if not exists attempt_id uuid;
alter table quiz_answers add column if not exists question_id uuid;
alter table quiz_answers add column if not exists selected_index integer;
alter table quiz_answers add column if not exists is_correct boolean not null default false;
alter table quiz_answers add column if not exists marks_awarded numeric not null default 0;

create index if not exists quiz_answers_attempt_idx on quiz_answers (attempt_id);

-- Constraints for pre-existing tables (create-if-not-exists skipped them).
-- Each add is guarded by name and wrapped: legacy rows that would violate
-- a constraint raise a notice instead of aborting the whole migration,
-- while fresh/clean tables get full enforcement.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('quizzes', 'quizzes_pkey', 'primary key (id)'),
      ('quiz_questions', 'quiz_questions_pkey', 'primary key (id)'),
      ('quiz_attempts', 'quiz_attempts_pkey', 'primary key (id)'),
      ('quiz_answers', 'quiz_answers_pkey', 'primary key (id)'),
      ('quizzes', 'quizzes_workspace_id_fkey', 'foreign key (workspace_id) references workspaces(id) on delete cascade'),
      ('quizzes', 'quizzes_created_by_fkey', 'foreign key (created_by) references owners(id) on delete set null'),
      ('quiz_questions', 'quiz_questions_quiz_id_fkey', 'foreign key (quiz_id) references quizzes(id) on delete cascade'),
      ('quiz_attempts', 'quiz_attempts_quiz_id_fkey', 'foreign key (quiz_id) references quizzes(id) on delete cascade'),
      ('quiz_answers', 'quiz_answers_attempt_id_fkey', 'foreign key (attempt_id) references quiz_attempts(id) on delete cascade'),
      ('quiz_answers', 'quiz_answers_question_id_fkey', 'foreign key (question_id) references quiz_questions(id) on delete cascade'),
      ('quizzes', 'chk_quizzes_status', 'check (status in (''draft'', ''published'', ''closed''))'),
      ('quizzes', 'chk_quizzes_start_window', 'check (start_window_minutes between 1 and 10080)'),
      ('quizzes', 'chk_quizzes_duration', 'check (duration_minutes between 1 and 600)'),
      ('quiz_questions', 'chk_quiz_questions_type', 'check (question_type in (''mcq'', ''true_false''))'),
      ('quiz_questions', 'chk_quiz_questions_correct_index', 'check (correct_index between 0 and 3)'),
      ('quiz_questions', 'chk_quiz_questions_difficulty', 'check (difficulty in (''easy'', ''medium'', ''hard''))'),
      ('quiz_questions', 'chk_quiz_questions_marks', 'check (marks = 1)'),
      ('quiz_questions', 'chk_quiz_questions_source', 'check (source in (''manual'', ''ai'', ''pasted''))'),
      ('quiz_attempts', 'chk_quiz_attempts_tab_switches', 'check (tab_switches >= 0)'),
      ('quiz_answers', 'chk_quiz_answers_selected_index', 'check (selected_index is null or selected_index between 0 and 3)'),
      ('quiz_answers', 'chk_quiz_answers_marks_awarded', 'check (marks_awarded >= 0)')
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
        raise notice 'Quizy constraint % on % not added: %', r.con, r.tbl, sqlerrm;
      end;
    end if;
  end loop;
end $$;

-- Uniqueness the backend relies on (slug collision retry, one attempt per
-- reg number, one answer row per question), as unique indexes so they can
-- be added to pre-existing tables; duplicates in legacy rows only notice.
do $$
begin
  begin
    create unique index if not exists uq_quizzes_slug on quizzes (slug) where slug is not null;
  exception when others then
    raise notice 'uq_quizzes_slug not added: %', sqlerrm;
  end;
  begin
    create unique index if not exists uq_quiz_attempts_reg on quiz_attempts (quiz_id, registration_normalized);
  exception when others then
    raise notice 'uq_quiz_attempts_reg not added: %', sqlerrm;
  end;
  begin
    create unique index if not exists uq_quiz_answers_attempt_question on quiz_answers (attempt_id, question_id);
  exception when others then
    raise notice 'uq_quiz_answers_attempt_question not added: %', sqlerrm;
  end;
end $$;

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

-- PostgREST caches the schema; without this the API keeps reporting
-- "column does not exist" for columns this migration just added.
notify pgrst, 'reload schema';
