# Database migrations

`database/schema.sql` is the base schema. Apply migrations in this folder
after it, in filename order. Every migration here is written to be safe to
re-run.

| Migration | What it adds |
|---|---|
| `20261212_phase_3e1_review.sql` | Review workflow columns (legacy rows stay `NULL`, new submissions default to `pending`), `notification_jobs` outbox, atomic `apply_review`, file-race closure (`register_submission_file` + unique storage-path index), dispatcher claim function |

Before applying the Phase 3E-1 migration to a database that already has
files, run its preflight duplicate check (in the file header). Apply to
staging first and run the live checks before production.

Rollback is code-only: deploy the previous backend/frontend and leave the
additive schema in place so review, audit and notification data survive.
