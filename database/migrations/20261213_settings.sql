-- Settings pages: notification preferences + workspace profile fields.
-- Additive and safe to re-run. Live DB already has owners.notification_prefs
-- and workspaces.description/deleted_at; this guarantees them everywhere.
alter table owners add column if not exists notification_prefs jsonb
  not null default '{"new_submission_email":true,"deadline_email":true,"team_invite_email":true}'::jsonb;
alter table workspaces add column if not exists description text;
alter table workspaces add column if not exists deleted_at timestamptz;
alter table workspaces alter column brand_color set default '#DC2626';
