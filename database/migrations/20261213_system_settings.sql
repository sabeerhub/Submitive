-- Submitiv owner system settings (Sabeer 2026-12-13). Additive, re-runnable.
-- One row (id=1): maintenance mode + scheduled window, feature toggles
-- (Quizy / AI / submissions) and the announcement banner.
-- monitor_audit records every owner change. Backend enforces RBAC:
-- owner writes, admin/support read only. RLS on, no permissive policy.

create table if not exists public.system_settings (
  id integer primary key check (id = 1),
  maintenance_enabled boolean not null default false,
  maintenance_message text not null default 'Submitiv is down for a short maintenance. Please try again soon.',
  maintenance_starts_at timestamptz,
  maintenance_ends_at timestamptz,
  quizy_enabled boolean not null default true,
  ai_enabled boolean not null default true,
  submissions_enabled boolean not null default true,
  announcement_enabled boolean not null default false,
  announcement_text text not null default '',
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.system_settings add column if not exists maintenance_enabled boolean not null default false;
alter table public.system_settings add column if not exists maintenance_message text not null default 'Submitiv is down for a short maintenance. Please try again soon.';
alter table public.system_settings add column if not exists maintenance_starts_at timestamptz;
alter table public.system_settings add column if not exists maintenance_ends_at timestamptz;
alter table public.system_settings add column if not exists quizy_enabled boolean not null default true;
alter table public.system_settings add column if not exists ai_enabled boolean not null default true;
alter table public.system_settings add column if not exists submissions_enabled boolean not null default true;
alter table public.system_settings add column if not exists announcement_enabled boolean not null default false;
alter table public.system_settings add column if not exists announcement_text text not null default '';
alter table public.system_settings add column if not exists updated_by text;
alter table public.system_settings add column if not exists updated_at timestamptz not null default now();
insert into public.system_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.monitor_audit (
  id uuid primary key default gen_random_uuid(),
  actor_email text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.monitor_audit add column if not exists actor_email text;
alter table public.monitor_audit add column if not exists action text;
alter table public.monitor_audit add column if not exists detail jsonb not null default '{}'::jsonb;
alter table public.monitor_audit add column if not exists created_at timestamptz not null default now();
create index if not exists idx_monitor_audit_created on public.monitor_audit(created_at desc);

alter table public.system_settings enable row level security;
alter table public.monitor_audit enable row level security;

do $$
declare
  pol record;
  tbl text;
begin
  foreach tbl in array array['system_settings', 'monitor_audit'] loop
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = tbl
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, tbl);
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
