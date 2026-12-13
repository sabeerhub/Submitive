import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * Static contract checks for the Phase 3E-1 migration SQL.
 *
 * There is no local Postgres in this environment and live/staging access
 * is out of scope, so the SQL cannot be executed here. These assertions
 * pin the safety-critical clauses so a careless edit cannot silently
 * drop one; they do NOT prove the migration applies cleanly — that is a
 * staging check, still owed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(
  join(here, "../../database/migrations/20261212_phase_3e1_review.sql"),
  "utf8"
);
const lower = sql.toLowerCase();

describe("Phase 3E-1 migration contract", () => {
  it("keeps legacy rows NULL and defaults only new rows to pending (D2)", () => {
    expect(lower).toContain("add column if not exists review_status");
    expect(lower).toContain("alter column review_status set default 'pending'");
    expect(lower).not.toContain("update submissions set review_status");
  });

  it("requires feedback for rejected and needs_correction inside apply_review (D3)", () => {
    expect(sql).toContain("p_outcome in ('needs_correction','rejected') and v_feedback is null");
    expect(sql).toContain("REVIEW_FEEDBACK_REQUIRED");
  });

  it("re-checks owner/admin role inside apply_review (D1)", () => {
    expect(sql).toContain("v_role not in ('owner','admin')");
    expect(sql).toContain("REVIEW_FORBIDDEN");
  });

  it("only reviews completed submissions, never identity-only rows", () => {
    expect(sql).toContain("v_submission.status <> 'completed'");
    expect(sql).toContain("REVIEW_NOT_COMPLETED");
  });

  it("locks the submission row before deciding (concurrent reviews serialize)", () => {
    expect(lower).toContain("from submissions where id = p_submission_id for update");
  });

  it("writes audit always and the outbox job only with an email (D4)", () => {
    expect(lower).toContain("insert into audit_logs");
    expect(sql).toContain("v_submission.submitter_email is not null");
    expect(lower).toContain("insert into notification_jobs");
    expect(lower).toContain("audit_id            uuid not null unique");
  });

  it("closes the file race with a unique index and atomic register function (D6)", () => {
    expect(lower).toContain("create unique index if not exists uq_submission_files_storage_path");
    expect(lower).toContain("on conflict (storage_path) do nothing");
    expect(sql).toContain("storage_used_bytes = greatest(0, storage_used_bytes + p_size_bytes)");
    expect(sql).toContain("FILE_LIMIT_REACHED");
  });

  it("claims jobs with SKIP LOCKED, reclaims stale processing, dead-letters at 12h (D5/D8)", () => {
    expect(lower).toContain("for update skip locked");
    expect(lower).toContain("interval '10 minutes'");
    expect(lower).toContain("interval '12 hours'");
    expect(lower).toContain("'dead_letter'");
  });

  it("revokes function execute from public/anon/authenticated, grants service_role only", () => {
    expect(lower).toContain("revoke execute on function %s from public");
    expect(lower).toContain("revoke execute on function %s from anon");
    expect(lower).toContain("revoke execute on function %s from authenticated");
    expect(lower).toContain("grant execute on function %s to service_role");
  });

  it("is safe to re-run: guarded columns/indexes/policies and drop-before-create functions", () => {
    expect(lower).toContain("create table if not exists notification_jobs");
    expect(lower).toContain("create index if not exists idx_submissions_form_review");
    expect(lower).toContain("drop policy if exists notification_jobs_isolation");
    expect(lower).toContain("drop function if exists apply_review");
    expect(lower).toContain("drop function if exists register_submission_file");
    expect(lower).toContain("drop function if exists claim_notification_jobs");
  });

  it("never drops review data as a rollback", () => {
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("drop column");
    expect(lower).toContain("rollback: code-only");
  });
});

const trackingSql = readFileSync(
  join(here, "../../database/migrations/20261212_tracking_grading.sql"),
  "utf8"
);
const trackingLower = trackingSql.toLowerCase();

describe("Tracking + grading migration contract", () => {
  it("adds identity_mode with a safe default and guarded check", () => {
    expect(trackingLower).toContain("add column if not exists identity_mode");
    expect(trackingLower).toContain("default 'email_or_registration'");
    expect(trackingLower).toContain("chk_forms_identity_mode");
  });

  it("adds first-class registration number and grade columns with checks", () => {
    expect(trackingLower).toContain("add column if not exists submitter_registration_number");
    expect(trackingLower).toContain("add column if not exists score numeric");
    expect(trackingLower).toContain("chk_submissions_grade");
    expect(trackingLower).toContain("score <= max_score");
  });

  it("replaces apply_review with the graded signature and grade guard", () => {
    expect(trackingLower).toContain("drop function if exists apply_review(uuid, uuid, text, text, text)");
    expect(trackingSql).toContain("p_score numeric default null");
    expect(trackingSql).toContain("REVIEW_GRADE_INVALID");
    expect(trackingSql).toContain("score = p_score");
    expect(trackingLower).toContain("revoke execute on function %s from public");
    expect(trackingLower).toContain("grant execute on function %s to service_role");
  });

  it("never drops data columns/tables", () => {
    expect(trackingLower).not.toContain("drop table");
    expect(trackingLower).not.toContain("drop column");
  });
});

describe("Team + Quizy migration RLS repair contract", () => {
  const teamSql = readFileSync(join(here, "../../database/migrations/20261213_team_invites.sql"), "utf8");
  const quizSql = readFileSync(join(here, "../../database/migrations/20261213_quiz_generator.sql"), "utf8");
  it("never uses auth.uid() or user_id in a policy expression", () => {
    for (const sql of [teamSql, quizSql]) {
      const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").toLowerCase();
      expect(code).not.toContain("auth.uid");
      expect(code).not.toContain("m.user_id");
    }
  });
  it("drops stray invite policies and installs owner_id-based isolation", () => {
    expect(teamSql).toContain("from pg_policies");
    expect(teamSql).toContain("create policy workspace_invites_isolation");
    expect(teamSql).toContain("where owner_id = nullif(current_setting('request.owner_id', true), '')::uuid");
  });
  it("backfills notification_jobs columns apply_review inserts", () => {
    for (const col of ["audit_id", "submission_id", "workspace_id", "recipient_email", "next_attempt_at"]) {
      expect(teamSql.toLowerCase()).toContain(`add column if not exists ${col}`);
    }
  });
  it("quiz tables get RLS isolation via my_workspace_ids", () => {
    for (const p of ["quizzes_isolation", "quiz_questions_isolation", "quiz_attempts_isolation", "quiz_answers_isolation"]) {
      expect(quizSql).toContain(`create policy ${p}`);
    }
  });
});
