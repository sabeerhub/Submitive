-- Performance indexes for low-internet / growing data. Additive, re-runnable.
create index if not exists idx_forms_workspace_created on public.forms(workspace_id, created_at desc);
create index if not exists idx_forms_slug on public.forms(slug);
create index if not exists idx_submissions_form_created on public.submissions(form_id, created_at desc);
create index if not exists idx_submissions_workspace_created on public.submissions(workspace_id, created_at desc);
create index if not exists idx_workspace_members_owner on public.workspace_members(owner_id);
create index if not exists idx_workspace_members_workspace on public.workspace_members(workspace_id);
create index if not exists idx_owners_email_lower on public.owners(lower(email));
create index if not exists idx_quiz_attempts_reg on public.quiz_attempts(quiz_id, registration_normalized);
notify pgrst, 'reload schema';
