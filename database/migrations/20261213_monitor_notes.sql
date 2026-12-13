-- Monitor support notes (Sabeer 2026-12-13). Additive, re-runnable.
create table if not exists public.monitor_notes (
  id uuid primary key default gen_random_uuid(),
  author_email text not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.monitor_notes add column if not exists author_email text;
alter table public.monitor_notes add column if not exists body text;
alter table public.monitor_notes add column if not exists created_at timestamptz not null default now();
create index if not exists idx_monitor_notes_created on public.monitor_notes(created_at desc);
alter table public.monitor_notes enable row level security;
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname='public' and tablename='monitor_notes' loop
    execute format('drop policy if exists %I on public.monitor_notes', pol.policyname);
  end loop;
end $$;
notify pgrst, 'reload schema';
