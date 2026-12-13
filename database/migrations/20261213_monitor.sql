-- Submitiv Monitor (Sabeer 2026-12-13). Additive, re-runnable.
-- error_events captures server errors + security events + AI usage so the
-- Monitor dashboard shows real failures, never invented numbers.
-- monitor_roles is the RBAC table: owner / admin / support.
-- The founding owner email also works via MONITOR_OWNER_EMAILS env on the
-- backend, so Monitor opens before this migration is applied; everyone
-- else needs a row here.

create table if not exists public.error_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'server_error',
  method text,
  path text,
  status integer,
  message text,
  actor_email text,
  metadata jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by text,
  created_at timestamptz not null default now()
);
alter table public.error_events add column if not exists kind text not null default 'server_error';
alter table public.error_events add column if not exists method text;
alter table public.error_events add column if not exists path text;
alter table public.error_events add column if not exists status integer;
alter table public.error_events add column if not exists message text;
alter table public.error_events add column if not exists actor_email text;
alter table public.error_events add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.error_events add column if not exists resolved_at timestamptz;
alter table public.error_events add column if not exists resolved_by text;
alter table public.error_events add column if not exists created_at timestamptz not null default now();

-- Drop and recreate the kind check so an old live rule cannot survive re-run.
alter table public.error_events drop constraint if exists error_events_kind_check;
alter table public.error_events add constraint error_events_kind_check
  check (kind in ('server_error','auth_failure','rate_limit','ai_generation','ai_failure'));

create index if not exists idx_error_events_created on public.error_events(created_at desc);
create index if not exists idx_error_events_kind_created on public.error_events(kind, created_at desc);

create table if not exists public.monitor_roles (
  email text primary key,
  role text not null default 'support',
  granted_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.monitor_roles add column if not exists role text not null default 'support';
alter table public.monitor_roles add column if not exists granted_by text;
alter table public.monitor_roles add column if not exists created_at timestamptz not null default now();
alter table public.monitor_roles add column if not exists updated_at timestamptz not null default now();

alter table public.monitor_roles drop constraint if exists monitor_roles_role_check;
alter table public.monitor_roles add constraint monitor_roles_role_check
  check (role in ('owner','admin','support'));

-- Backend uses the service role (bypasses RLS) and enforces RBAC in code.
-- RLS on with no permissive policy = anon/authenticated PostgREST access denied.
alter table public.error_events enable row level security;
alter table public.monitor_roles enable row level security;

do $$
declare
  pol record;
  tbl text;
begin
  foreach tbl in array array['error_events', 'monitor_roles'] loop
    for pol in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = tbl
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, tbl);
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
