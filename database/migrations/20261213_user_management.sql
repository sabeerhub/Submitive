-- Monitor standard user management (Sabeer 2026-12-13). Additive, re-runnable.
alter table public.owners add column if not exists disabled_at timestamptz;
alter table public.owners add column if not exists anonymized_at timestamptz;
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
alter table public.monitor_audit enable row level security;
do $$ declare pol record; begin
  for pol in select policyname from pg_policies where schemaname='public' and tablename='monitor_audit' loop
    execute format('drop policy if exists %I on public.monitor_audit', pol.policyname);
  end loop;
end $$;
notify pgrst, 'reload schema';
