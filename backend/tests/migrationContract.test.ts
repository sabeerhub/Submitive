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
  it("never uses auth.uid(), user_id or member_id in a policy expression", () => {
    for (const sql of [teamSql, quizSql]) {
      const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").toLowerCase();
      expect(code).not.toContain("auth.uid");
      expect(code).not.toContain("user_id");
      expect(code).not.toContain("member_id");
    }
  });
  it("drops legacy member policies + accept function, guards workspace_members columns", () => {
    // Live workspace_members: id, workspace_id, owner_id, role, invited_at,
    // accepted_at, status, invited_by, joined_at, created_at.
    for (const col of ["id", "workspace_id", "owner_id", "role", "invited_at", "accepted_at", "status", "invited_by", "joined_at", "created_at"]) {
      expect(teamSql.toLowerCase()).toContain(`alter table workspace_members add column if not exists ${col} `);
    }
    expect(teamSql).toContain("array['workspace_members', 'workspace_invites']");
    expect(teamSql).toContain("create policy members_isolation on workspace_members");
    expect(teamSql).toContain("proname = 'accept_workspace_invite'");
    expect(teamSql.toLowerCase()).toContain("drop function if exists %s cascade");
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

  // Live bug 2026-12-13: quizzes/workspace_invites pre-existed with a
  // different schema, create-if-not-exists skipped the columns, and the
  // API failed with "column does not exist". Every backend-used column
  // must have an explicit add-column-if-not-exists guard.
  it("adds every backend-used quiz/invite column if not exists (pre-existing tables)", () => {
    const columns: Record<string, string[]> = {
      quizzes: ["id", "workspace_id", "created_by", "title", "course_code", "course_title", "slug", "status", "opens_at", "start_window_minutes", "duration_minutes", "created_at", "updated_at", "published_at", "closed_at"],
      quiz_questions: ["id", "quiz_id", "position", "question", "question_type", "options", "correct_index", "difficulty", "marks", "explanation", "source_ref", "source", "created_at"],
      quiz_attempts: ["id", "quiz_id", "registration_number", "registration_normalized", "token_hash", "question_order", "option_order", "tab_switches", "saved_answers", "score", "total_marks", "started_at", "expires_at", "submitted_at"],
      quiz_answers: ["id", "attempt_id", "question_id", "selected_index", "is_correct", "marks_awarded"],
    };
    for (const [table, cols] of Object.entries(columns)) {
      for (const col of cols) {
        expect(quizSql.toLowerCase()).toContain(`alter table ${table} add column if not exists ${col} `);
      }
    }
    for (const col of ["id", "workspace_id", "email", "role", "token", "status", "invited_by", "expires_at", "accepted_at", "created_at"]) {
      expect(teamSql.toLowerCase()).toContain(`alter table workspace_invites add column if not exists ${col} `);
    }
  });

  it("column guards come before indexes/policies that reference them", () => {
    const quizLower = quizSql.toLowerCase();
    expect(quizLower.indexOf("add column if not exists workspace_id")).toBeLessThan(
      quizLower.indexOf("create index if not exists quizzes_workspace_idx")
    );
    expect(quizLower.indexOf("add column if not exists course_code")).toBeLessThan(
      quizLower.indexOf("create policy quizzes_isolation")
    );
    const teamLower = teamSql.toLowerCase();
    expect(teamLower.indexOf("add column if not exists token")).toBeLessThan(
      teamLower.indexOf("create unique index if not exists idx_invites_token")
    );
  });

  it("adds constraints/uniqueness safely and reloads the PostgREST schema", () => {
    for (const sql of [quizSql, teamSql]) {
      expect(sql.toLowerCase()).toContain("notify pgrst, 'reload schema'");
      expect(sql.toLowerCase()).toContain("exception when others then");
      expect(sql.toLowerCase()).not.toContain("drop table");
      expect(sql.toLowerCase()).not.toContain("drop column");
    }
    for (const idx of ["uq_quizzes_slug", "uq_quiz_attempts_reg", "uq_quiz_answers_attempt_question"]) {
      expect(quizSql).toContain(`create unique index if not exists ${idx}`);
    }
  });

  // Live incident 2026-12-13 (third round): after course_code/workspace_id
  // were repaired, POST /api/quiz failed on course_title in the schema
  // cache — even though its guard already existed above. Enumerate EVERY
  // column the backend touches, prove each is really referenced by backend
  // source, and pin a public-qualified guard for each in the dedicated
  // repair migration so one re-apply fixes all of them at once.
  it("enumerates every backend quiz column and pins repair-migration guards", () => {
    const repairSql = readFileSync(
      join(here, "../../database/migrations/20261213_quiz_columns_repair.sql"),
      "utf8"
    ).toLowerCase();
    const backendSources = [
      readFileSync(join(here, "../src/routes/quiz.ts"), "utf8"),
      readFileSync(join(here, "../src/services/quiz.ts"), "utf8"),
      readFileSync(join(here, "../src/routes/workspaces.ts"), "utf8"),
    ].join("\n");
    // Insert/update keys, select lists, eq/order/is/in filters and row
    // property access, audited per table (see repair migration header).
    const backendColumns: Record<string, string[]> = {
      quizzes: ["id", "workspace_id", "created_by", "title", "course_code", "course_title", "slug", "status", "opens_at", "start_window_minutes", "duration_minutes", "created_at", "updated_at", "published_at", "closed_at"],
      quiz_questions: ["id", "quiz_id", "position", "question", "question_type", "options", "correct_index", "difficulty", "marks", "explanation", "source_ref", "source", "created_at"],
      quiz_attempts: ["id", "quiz_id", "registration_number", "registration_normalized", "token_hash", "question_order", "option_order", "tab_switches", "saved_answers", "score", "total_marks", "started_at", "expires_at", "submitted_at"],
      quiz_answers: ["id", "attempt_id", "question_id", "selected_index", "is_correct", "marks_awarded"],
    };
    let total = 0;
    for (const [table, cols] of Object.entries(backendColumns)) {
      for (const col of cols) {
        total++;
        // Referenced by backend code (key, select item, filter or access).
        expect(backendSources).toMatch(new RegExp(`\\b${col}\\b`));
        // Guarded in BOTH the generator migration and the repair file.
        expect(quizSql.toLowerCase()).toContain(`alter table ${table} add column if not exists ${col} `);
        expect(repairSql).toContain(`alter table public.${table} add column if not exists ${col} `);
      }
    }
    expect(total).toBe(48);
    // The exact live failure: course_title is inserted AND updated.
    expect(backendSources.match(/course_title:/g)?.length).toBeGreaterThanOrEqual(2);
    expect(repairSql).toContain("notify pgrst, 'reload schema'");
    expect(repairSql).not.toContain("drop table");
    expect(repairSql).not.toContain("drop column");
    // All 24 columns added by the live direct fix are covered by the
    // 48 public-qualified guards pinned above.
    expect(repairSql.match(/add column if not exists/g)?.length).toBe(48);
  });

  // Live direct fix 2026-12-13: legacy NOT NULL columns the backend never
  // writes blocked inserts. The repair migration must relax exactly those
  // four, each in a guarded DO block (exists + still NOT NULL), so it is a
  // no-op on fresh schemas and safe to re-run.
  it("relaxes legacy NOT NULL quiz columns in guarded DO blocks", () => {
    const repairSql = readFileSync(
      join(here, "../../database/migrations/20261213_quiz_columns_repair.sql"),
      "utf8"
    ).toLowerCase();
    const legacy: Array<[string, string]> = [
      ["quizzes", "user_id"],
      ["quiz_questions", "prompt"],
      ["quiz_questions", "correct_answer"],
      ["quiz_attempts", "user_id"],
    ];
    for (const [table, col] of legacy) {
      expect(repairSql).toContain(`table_name = '${table}'`);
      expect(repairSql).toContain(`column_name = '${col}' and is_nullable = 'no'`);
      expect(repairSql).toContain(
        `execute 'alter table public.${table} alter column ${col} drop not null'`
      );
    }
    expect(repairSql.match(/do \$\$/g)?.length).toBe(4);
    expect(repairSql).toContain("from information_schema.columns");
    // Relaxations run before the schema reload that exposes them.
    expect(repairSql.lastIndexOf("drop not null")).toBeLessThan(
      repairSql.indexOf("notify pgrst, 'reload schema'")
    );
  });


  // Live incident 2026-12-13: student submit failed with Postgres 42P10
  // because live quiz_answers lacked the unique index behind the
  // (attempt_id, question_id) ON CONFLICT arbiter. The dedicated repair
  // must dedupe first, then create the index unconditionally (no
  // notice-only DO block that can silently skip it again).
  it("quiz answers unique repair dedupes then creates the arbiter index", () => {
    const sql = readFileSync(
      join(here, "../../database/migrations/20261213_quiz_answers_unique.sql"),
      "utf8"
    ).toLowerCase();
    expect(sql).toContain("delete from public.quiz_answers");
    expect(sql).toContain("partition by attempt_id, question_id");
    expect(sql).toContain(
      "create unique index if not exists uq_quiz_answers_attempt_question"
    );
    expect(sql).toContain("on public.quiz_answers (attempt_id, question_id)");
    expect(sql.indexOf("delete from public.quiz_answers")).toBeLessThan(
      sql.indexOf("create unique index if not exists uq_quiz_answers_attempt_question")
    );
    expect(sql).toContain("not i.indisunique");
    expect(sql).toContain("notify pgrst, 'reload schema'");
    expect(sql).not.toContain("drop table");
    expect(sql).not.toContain("drop column");
  });

  it("members embed names the FK column (ambiguous owners relationship live)", () => {
    const workspacesTs = readFileSync(join(here, "../src/routes/workspaces.ts"), "utf8");
    expect(workspacesTs).toContain("owner:owners!owner_id(id, email, full_name, avatar_url)");
    expect(workspacesTs).not.toContain("owner:owners(id");
  });
});

describe("Performance indexes migration contract", () => {
  const perfSql = readFileSync(
    join(here, "../../database/migrations/20261213_performance_indexes.sql"),
    "utf8"
  ).toLowerCase();
  it("indexes submissions by submitted_at, never created_at", () => {
    expect(perfSql).toContain("idx_submissions_form_submitted on public.submissions(form_id, submitted_at desc)");
    expect(perfSql).toContain("idx_submissions_workspace_submitted on public.submissions(workspace_id, submitted_at desc)");
    expect(perfSql).not.toMatch(/submissions\([^)]*created_at/);
  });
});
