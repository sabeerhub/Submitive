-- Submission creation categories (Sabeer 2026-12-13). Additive, re-runnable.
alter table public.forms add column if not exists category text not null default 'general';
alter table public.forms add column if not exists allow_late boolean not null default false;
alter table public.forms alter column closes_at drop not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='forms_category_check') then
    alter table public.forms add constraint forms_category_check
      check (category in ('assignment','project_review','job','grant','event','customer','general'));
  end if;
end $$;

-- Assignment hard rule in DB too: deadline required, never late.
do $$ begin
  if not exists (select 1 from pg_constraint where conname='forms_assignment_deadline_check') then
    alter table public.forms add constraint forms_assignment_deadline_check
      check (category <> 'assignment' or (closes_at is not null and allow_late = false and duplicate_policy = 'one_per_matric'));
  end if;
end $$;

-- Allow one-per-organisation duplicate policy (grant).
alter table public.forms drop constraint if exists forms_duplicate_policy_check;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='forms_duplicate_policy_check') then
    alter table public.forms add constraint forms_duplicate_policy_check
      check (duplicate_policy in ('unlimited','one_per_email','one_per_matric','one_per_employee_id','one_per_phone','one_per_organization'));
  end if;
end $$;

notify pgrst, 'reload schema';
