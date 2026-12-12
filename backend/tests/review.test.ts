import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Phase 3E-1 tests for PATCH /api/submissions/manage/:id/review plus the
 * review filter on GET /manage and review history on GET /manage/:id.
 *
 * The Supabase client is mocked and the apply_review RPC is faked with
 * the same contract as the SQL function (role check, feedback rule,
 * legacy NULL, idempotent replay, audit + outbox writes). These tests
 * prove the API layer's decisions; they do NOT prove the real Postgres
 * function's atomicity — that needs the staging checks. The migration's
 * SQL contract is asserted separately in migrationContract.test.ts.
 */

const WS = "11111111-1111-1111-1111-111111111111";
const FORM = "22222222-2222-2222-2222-222222222222";
const OWNER = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const ADMIN = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const MEMBER = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const STRANGER = "dddddddd-dddd-dddd-dddd-dddddddddddd";

function subId(n: number) {
  return `33333333-3333-3333-3333-33333333333${n}`;
}

type Row = Record<string, any>;

const state = vi.hoisted(() => ({
  submissions: [] as Row[],
  members: [] as Row[],
  forms: [] as Row[],
  audit: [] as Row[],
  jobs: [] as Row[],
}));

vi.mock("../src/config/supabase.js", () => {
  function builder(table: string) {
    const predicates: Array<(row: Row) => boolean> = [];
    let countMode = false;
    let headMode = false;

    function rows(): Row[] {
      const source =
        table === "submissions"
          ? state.submissions
          : table === "workspace_members"
            ? state.members
            : table === "forms"
              ? state.forms
              : table === "audit_logs"
                ? state.audit
                : [];
      return source.filter((row) => predicates.every((p) => p(row)));
    }
    function finish(single: boolean) {
      const matched = rows();
      if (countMode) return { data: headMode ? null : matched, count: matched.length, error: null };
      if (single) {
        return matched[0]
          ? { data: matched[0], error: null }
          : { data: null, error: { message: "row not found" } };
      }
      return { data: matched, error: null };
    }
    const b: Record<string, any> = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) countMode = true;
        if (opts?.head) headMode = true;
        return b;
      },
      eq: (k: string, v: unknown) => {
        predicates.push((row) =>
          k === "metadata->>submission_id" ? row.metadata?.submission_id === v : row[k] === v
        );
        return b;
      },
      is: (k: string, v: unknown) => {
        predicates.push((row) => (row[k] ?? null) === v);
        return b;
      },
      or: () => b,
      order: () => b,
      range: () => b,
      limit: () => b,
      single: () => Promise.resolve(finish(true)),
      maybeSingle: () => {
        const matched = rows();
        return Promise.resolve({ data: matched[0] ?? null, error: null });
      },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(finish(false)).then(res, rej),
    };
    return b;
  }

  // Fake apply_review with the SQL function's contract.
  async function applyReview(args: Row) {
    const submission = state.submissions.find((s) => s.id === args.p_submission_id);
    if (!submission) return { data: null, error: { message: "REVIEW_NOT_FOUND: submission not found" } };
    const member = state.members.find(
      (m) => m.workspace_id === submission.workspace_id && m.owner_id === args.p_reviewer_id
    );
    if (!member || !["owner", "admin"].includes(member.role)) {
      return { data: null, error: { message: "REVIEW_FORBIDDEN: only workspace owners and admins" } };
    }
    const feedback = args.p_feedback?.trim() ? args.p_feedback.trim() : null;
    if (["rejected", "needs_correction"].includes(args.p_outcome) && !feedback) {
      return { data: null, error: { message: "REVIEW_FEEDBACK_REQUIRED: feedback is required" } };
    }
    if (submission.review_status && submission.review_status !== "pending") {
      const replay =
        args.p_idempotency_key &&
        submission.review_idempotency_key === args.p_idempotency_key &&
        submission.reviewed_by === args.p_reviewer_id &&
        submission.review_status === args.p_outcome &&
        (submission.review_feedback ?? null) === feedback;
      if (replay) {
        const audit = state.audit.find((a) => a.metadata.idempotency_key === args.p_idempotency_key);
        return {
          data: {
            submission: { id: submission.id, review_status: submission.review_status },
            audit_id: audit?.id ?? null,
            notification_queued: state.jobs.some((j) => j.audit_id === audit?.id),
            idempotent_replay: true,
          },
          error: null,
        };
      }
      return { data: null, error: { message: "REVIEW_ALREADY_REVIEWED: already reviewed" } };
    }
    if (submission.status !== "completed") {
      return { data: null, error: { message: "REVIEW_NOT_COMPLETED: not finished" } };
    }
    const previous = submission.review_status ?? null;
    submission.review_status = args.p_outcome;
    submission.review_feedback = feedback;
    submission.reviewed_by = args.p_reviewer_id;
    submission.reviewed_at = new Date().toISOString();
    submission.review_idempotency_key = args.p_idempotency_key;
    const audit = {
      id: `audit-${state.audit.length + 1}`,
      workspace_id: submission.workspace_id,
      actor_id: args.p_reviewer_id,
      action: `submission.${args.p_outcome}`,
      metadata: {
        submission_id: submission.id,
        previous_review_status: previous,
        new_review_status: args.p_outcome,
        feedback,
        idempotency_key: args.p_idempotency_key,
      },
      created_at: new Date().toISOString(),
    };
    state.audit.push(audit);
    let queued = false;
    if (submission.submitter_email?.trim()) {
      state.jobs.push({ id: `job-${state.jobs.length + 1}`, audit_id: audit.id, submission_id: submission.id });
      queued = true;
    }
    return {
      data: {
        submission: { id: submission.id, review_status: submission.review_status, review_feedback: feedback },
        audit_id: audit.id,
        notification_queued: queued,
        idempotent_replay: false,
      },
      error: null,
    };
  }

  return {
    supabase: {
      from: (t: string) => builder(t),
      rpc: async (fn: string, args: Row) =>
        fn === "apply_review" ? applyReview(args) : { data: null, error: { message: `unknown rpc ${fn}` } },
    },
    createSignedUploadUrl: vi.fn(),
    createSignedDownloadUrl: vi.fn(async () => "https://example.invalid/signed"),
    downloadFileBuffer: vi.fn(),
    getStoredFileMetadata: vi.fn(async () => null),
    incrementWorkspaceStorage: vi.fn(async () => {}),
  };
});

vi.mock("../src/services/email.js", () => ({
  sendSubmissionConfirmation: vi.fn(async () => {}),
  sendOwnerNewSubmissionNotice: vi.fn(async () => {}),
  sendReviewOutcome: vi.fn(async () => "provider-id"),
  sendDeadlineReminder: vi.fn(async () => {}),
}));

vi.mock("../src/middleware/auth.js", () => ({
  requireAuth: (req: any, _res: unknown, next: () => void) => {
    req.owner = { id: req.headers["x-owner-id"] ?? OWNER, firebaseUid: "uid", email: "owner@example.com" };
    next();
  },
  requireFirebaseAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("../src/middleware/rateLimiter.js", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { apiLimiter: pass, submissionLimiter: pass, receiptLimiter: pass, reviewLimiter: pass, cronLimiter: pass, publicReadLimiter: pass, authLimiter: pass, trackingLimiter: pass, trackingLimiter: pass };
});

import { submissionsRouter } from "../src/routes/submissions.js";
import { errorHandler } from "../src/middleware/errorHandler.js";

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/submissions", submissionsRouter);
  app.use(errorHandler);
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function makeSubmission(n: number, overrides: Row = {}): Row {
  return {
    id: subId(n),
    form_id: FORM,
    workspace_id: WS,
    reference_number: `STV-2026-000000${n}`,
    submitter_email: "student@example.com",
    submitter_name: "Student",
    status: "completed",
    review_status: "pending",
    review_feedback: null,
    reviewed_by: null,
    reviewed_at: null,
    review_idempotency_key: null,
    submitted_at: new Date().toISOString(),
    form: { id: FORM, title: "Assignment", form_fields: [] },
    ...overrides,
  };
}

beforeEach(() => {
  state.members = [
    { workspace_id: WS, owner_id: OWNER, role: "owner" },
    { workspace_id: WS, owner_id: ADMIN, role: "admin" },
    { workspace_id: WS, owner_id: MEMBER, role: "member" },
  ];
  state.forms = [{ id: FORM, workspace_id: WS, title: "Assignment" }];
  state.submissions = [makeSubmission(1)];
  state.audit = [];
  state.jobs = [];
});

async function review(ownerId: string, id: string, body: Row, headers: Row = {}) {
  const res = await fetch(`${base}/api/submissions/manage/${id}/review`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-owner-id": ownerId, ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Row };
}

describe("PATCH /api/submissions/manage/:id/review", () => {
  it("lets the workspace owner mark a pending submission reviewed, with audit + email job", async () => {
    const res = await review(OWNER, subId(1), { outcome: "reviewed" });
    expect(res.status).toBe(200);
    expect(res.json.submission.review_status).toBe("reviewed");
    expect(res.json.notification_queued).toBe(true);
    expect(state.audit).toHaveLength(1);
    expect(state.audit[0].action).toBe("submission.reviewed");
    expect(state.jobs).toHaveLength(1);
  });

  it("lets an admin ask for a correction with feedback", async () => {
    const res = await review(ADMIN, subId(1), { outcome: "needs_correction", feedback: "Fix page 2." });
    expect(res.status).toBe(200);
    expect(state.submissions[0].review_status).toBe("needs_correction");
    expect(state.submissions[0].review_feedback).toBe("Fix page 2.");
  });

  it("denies a plain member with 403 and writes nothing (D1)", async () => {
    const res = await review(MEMBER, subId(1), { outcome: "reviewed" });
    expect(res.status).toBe(403);
    expect(state.audit).toHaveLength(0);
    expect(state.jobs).toHaveLength(0);
    expect(state.submissions[0].review_status).toBe("pending");
  });

  it("hides the submission from a stranger with 404", async () => {
    const res = await review(STRANGER, subId(1), { outcome: "reviewed" });
    expect(res.status).toBe(404);
    expect(state.audit).toHaveLength(0);
  });

  it("reviews a legacy NULL submission directly to an outcome (D2)", async () => {
    state.submissions = [makeSubmission(1, { review_status: null })];
    const res = await review(OWNER, subId(1), { outcome: "rejected", feedback: "Wrong course." });
    expect(res.status).toBe(200);
    expect(state.audit[0].metadata.previous_review_status).toBeNull();
    expect(state.submissions[0].review_status).toBe("rejected");
  });

  it("requires feedback for rejected (D3)", async () => {
    const res = await review(OWNER, subId(1), { outcome: "rejected" });
    expect(res.status).toBe(422);
    expect(state.audit).toHaveLength(0);
    expect(state.submissions[0].review_status).toBe("pending");
  });

  it("requires non-blank feedback for needs_correction (D3)", async () => {
    const res = await review(OWNER, subId(1), { outcome: "needs_correction", feedback: "   " });
    expect(res.status).toBe(422);
    expect(state.audit).toHaveLength(0);
  });

  it("skips the email job when there is no submitter email, but still audits (D4)", async () => {
    state.submissions = [makeSubmission(1, { submitter_email: null })];
    const res = await review(OWNER, subId(1), { outcome: "reviewed" });
    expect(res.status).toBe(200);
    expect(res.json.notification_queued).toBe(false);
    expect(state.audit).toHaveLength(1);
    expect(state.jobs).toHaveLength(0);
  });

  it("replays the same idempotency key without a second audit row or email", async () => {
    const headers = { "idempotency-key": "review-attempt-1" };
    const first = await review(OWNER, subId(1), { outcome: "rejected", feedback: "Late." }, headers);
    const second = await review(OWNER, subId(1), { outcome: "rejected", feedback: "Late." }, headers);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.json.idempotent_replay).toBe(true);
    expect(state.audit).toHaveLength(1);
    expect(state.jobs).toHaveLength(1);
  });

  it("refuses to review an unfinished (identity-only) submission", async () => {
    state.submissions = [makeSubmission(1, { status: "submitted" })];
    const res = await review(OWNER, subId(1), { outcome: "reviewed" });
    expect(res.status).toBe(409);
    expect(state.audit).toHaveLength(0);
    expect(state.jobs).toHaveLength(0);
  });

  it("conflicts a genuinely second review with 409", async () => {
    await review(OWNER, subId(1), { outcome: "reviewed" }, { "idempotency-key": "key-a" });
    const second = await review(ADMIN, subId(1), { outcome: "rejected", feedback: "No." }, { "idempotency-key": "key-b" });
    expect(second.status).toBe(409);
    expect(state.audit).toHaveLength(1);
    expect(state.jobs).toHaveLength(1);
  });
});

describe("GET /api/submissions/manage review filter", () => {
  beforeEach(() => {
    state.submissions = [
      makeSubmission(1, { review_status: "pending" }),
      makeSubmission(2, { review_status: "reviewed" }),
      makeSubmission(3, { review_status: null }),
      makeSubmission(4, { review_status: "rejected" }),
      makeSubmission(5, { review_status: "pending", status: "submitted" }),
    ];
  });

  async function list(params: string) {
    const res = await fetch(`${base}/api/submissions/manage?form_id=${FORM}${params}`, {
      headers: { "x-owner-id": OWNER },
    });
    return { status: res.status, json: (await res.json()) as Row };
  }

  it("filters to pending only and reports form-wide counts", async () => {
    const res = await list("&review_status=pending");
    expect(res.status).toBe(200);
    expect(res.json.submissions).toHaveLength(1);
    expect(res.json.submissions[0].review_status).toBe("pending");
    expect(res.json.review_counts).toEqual({
      pending: 1,
      reviewed: 1,
      needs_correction: 0,
      rejected: 1,
      legacy: 1,
      all: 5,
    });
  });

  it("filters legacy NULL rows separately from named states", async () => {
    const res = await list("&review_status=legacy");
    expect(res.status).toBe(200);
    expect(res.json.submissions).toHaveLength(1);
    expect(res.json.submissions[0].review_status).toBeNull();
  });

  it("rejects an unknown review filter", async () => {
    const res = await list("&review_status=bogus");
    expect(res.status).toBe(422);
  });
});

describe("GET /api/submissions/manage/:id review history", () => {
  it("returns the review fields and audit history", async () => {
    await review(OWNER, subId(1), { outcome: "needs_correction", feedback: "Fix page 2." });
    const res = await fetch(`${base}/api/submissions/manage/${subId(1)}`, {
      headers: { "x-owner-id": OWNER },
    });
    const json = (await res.json()) as Row;
    expect(res.status).toBe(200);
    expect(json.submission.review_status).toBe("needs_correction");
    expect(json.review_history).toHaveLength(1);
    expect(json.review_history[0].metadata.feedback).toBe("Fix page 2.");
  });
});
