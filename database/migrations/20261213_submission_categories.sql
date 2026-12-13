-- Submission creation categories (Sabeer 2026-12-13). Additive, re-runnable.
alter table public.forms add column if not exists category text not null default 'general';
alter table public.forms add column if not exists allow_late boolean not null default false;
alter table public.forms alter column closes_at drop not null;

-- Drop and recreate, never "add if missing": on 2026-12-13 the live
-- database already had a forms_category_check with old values, so the
-- if-missing form reported success while keeping the old rule, and
-- publish / save draft kept failing on his phone. Recreating makes
-- re-running this file always land the rule written here.
alter table public.forms drop constraint if exists forms_category_check;
alter table public.forms add constraint forms_category_check
  check (category in ('assignment','project_review','job','grant','event','customer','general'));

-- Assignment hard rule in DB too: deadline required, never late.
alter table public.forms drop constraint if exists forms_assignment_deadline_check;
alter table public.forms add constraint forms_assignment_deadline_check
  check (category <> 'assignment' or (closes_at is not null and allow_late = false and duplicate_policy = 'one_per_matric'));

-- Allow one-per-organisation duplicate policy (grant).
alter table public.forms drop constraint if exists forms_duplicate_policy_check;
alter table public.forms add constraint forms_duplicate_policy_check
  check (duplicate_policy in ('unlimited','one_per_email','one_per_matric','one_per_employee_id','one_per_phone','one_per_organization'));

notify pgrst, 'reload schema';
