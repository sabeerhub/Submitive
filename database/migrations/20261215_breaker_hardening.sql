-- Breaker hardening: anon key must never reach tenant tables directly.
-- Backend uses service role (bypasses RLS); frontend anon key is only for signed storage uploads.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname='public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
  end loop;
end $$;
notify pgrst, 'reload schema';
