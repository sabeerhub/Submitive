-- Submitiv Monitor owner pages (Sabeer 2026-12-13). Additive, re-runnable.
-- Alert preferences live on the system_settings singleton; backup_records
-- stores only owner-recorded verification checks (never invented status).
alter table public.system_settings add column if not exists alert_email_enabled boolean not null default true;
alter table public.system_settings add column if not exists alert_error_threshold integer not null default 5;
alter table public.system_settings add column if not exists alert_failed_login_threshold integer not null default 10;
alter table public.system_settings drop constraint if exists system_settings_alert_thresholds_check;
alter table public.system_settings add constraint system_settings_alert_thresholds_check
  check (alert_error_threshold between 1 and 1000 and alert_failed_login_threshold between 1 and 1000);

create table if not exists public.backup_records (
  id uuid primary key default gen_random_uuid(),
  recorded_by text not null,
  status text not null default 'verified' check (status in ('verified','failed','note')),
  note text not null default '',
  counts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.backup_records add column if not exists recorded_by text;
alter table public.backup_records add column if not exists status text not null default 'verified';
alter table public.backup_records add column if not exists note text not null default '';
alter table public.backup_records add column if not exists counts jsonb not null default '{}'::jsonb;
alter table public.backup_records add column if not exists created_at timestamptz not null default now();
alter table public.backup_records drop constraint if exists backup_records_status_check;
alter table public.backup_records add constraint backup_records_status_check check (status in ('verified','failed','note'));
create index if not exists idx_backup_records_created on public.backup_records(created_at desc);
alter table public.backup_records enable row level security;
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname='public' and tablename='backup_records' loop
    execute format('drop policy if exists %I on public.backup_records', pol.policyname);
  end loop;
end $$;
notify pgrst, 'reload schema';
