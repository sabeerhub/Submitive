-- ============================================================================
-- Quizy answer uniqueness repair (2026-12-13, live submit incident).
--
-- Live student submit failed with Postgres 42P10:
--   there is no unique or exclusion constraint matching the ON CONFLICT
--   specification
-- because finalizeAttempt upserts quiz_answers on
-- (attempt_id, question_id), but the pre-existing live quiz_answers table
-- never received the unique index: 20261213_quiz_generator.sql creates
-- uq_quiz_answers_attempt_question inside a DO block that only raises a
-- notice on failure (legacy duplicates would make it fail silently), and
-- 20261213_quiz_columns_repair.sql repaired columns only, no index.
--
-- This migration is the unmistakable fix, safe to re-run:
--   1. column guards (standalone safety),
--   2. delete duplicate (attempt_id, question_id) rows, keeping one row
--      per pair (duplicates carry the same graded answer; the attempt
--      score lives on quiz_attempts and is untouched),
--   3. drop a same-named non-unique index if one is squatting the name,
--   4. create the unique index the ON CONFLICT arbiter needs,
--   5. reload the PostgREST schema cache.
-- No table or column is dropped. The backend also falls back to
-- insert-missing-only on 42P10, so submits work before this is applied;
-- applying it restores database-level one-answer-per-question.
-- ============================================================================

alter table public.quiz_answers add column if not exists attempt_id uuid;
alter table public.quiz_answers add column if not exists question_id uuid;

-- One row per (attempt_id, question_id): keep the first physical row.
delete from public.quiz_answers a
using (
  select ctid,
         row_number() over (
           partition by attempt_id, question_id
           order by ctid
         ) as rn
  from public.quiz_answers
  where attempt_id is not null and question_id is not null
) dup
where a.ctid = dup.ctid and dup.rn > 1;

-- If a non-unique index already owns the target name, CREATE UNIQUE INDEX
-- IF NOT EXISTS would silently skip and the arbiter would still fail.
do $$
begin
  if exists (
    select 1
    from pg_index i
    join pg_class idx on idx.oid = i.indexrelid
    join pg_class tbl on tbl.oid = i.indrelid
    join pg_namespace ns on ns.oid = tbl.relnamespace
    where ns.nspname = 'public'
      and tbl.relname = 'quiz_answers'
      and idx.relname = 'uq_quiz_answers_attempt_question'
      and not i.indisunique
  ) then
    execute 'drop index public.uq_quiz_answers_attempt_question';
  end if;
end $$;

create unique index if not exists uq_quiz_answers_attempt_question
  on public.quiz_answers (attempt_id, question_id);

notify pgrst, 'reload schema';
