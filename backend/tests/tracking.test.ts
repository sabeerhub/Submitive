import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  generateReferenceNumber,
  normalizeReference,
  identityMatches,
  buildTrackingView,
  NEW_REFERENCE_RE,
  REFERENCE_ALPHABET,
} from "../src/services/tracking.js";
import { parseReviewInput } from "../src/services/review.js";

/**
 * Tracking + grading tests. Supabase is mocked; the SQL contract is pinned
 * in migrationContract.test.ts. Collision test: the first insert fails with
 * a reference_number unique violation (as Postgres would at 600-student
 * scale if two references ever matched) and the submission must still
 * succeed with a fresh reference — uniqueness guaranteed by the database
 * constraint + retry, not by luck.
 */

type Row = Record<string, any>;
const state = vi.hoisted(() => ({
  form: {} as Row,
  submissions: [] as Row[],
  insertAttempts: 0,
  collisionsBeforeSuccess: 0,
}));

vi.mock("../src/config/supabase.js", () => {
  function builder(table: string) {
    const predicates: Array<(row: Row) => boolean> = [];
    let inserted: Row | null = null;
    const b: Record<string, any> = {
      select: () => b,
      eq: (k: string, v: unknown) => {
        predicates.push((row) => row[k] === v);
        return b;
      },
      insert: (row: Row | Row[]) => {
        if (table === "submissions") inserted = row as Row;
        return b;
      },
      single: async () => {
        if (table === "forms") return { data: state.form, error: null };
        if (table === "submissions" && inserted) {
          state.insertAttempts++;
          if (state.collisionsBeforeSuccess > 0) {
            state.collisionsBeforeSuccess--;
            return {
              data: null,
              error: {
                code: "23505",
                message: 'duplicate key value violates unique constraint "submissions_reference_number_key"',
              },
            };
          }
          const row = { id: `sub-${state.insertAttempts}`, submitted_at: new Date().toISOString(), ...inserted };
          state.submissions.push(row);
          return { data: row, error: null };
        }
        return { data: null, error: { message: "row not found" } };
      },
      maybeSingle: async () => {
        const matched = state.submissions.filter((row) => predicates.every((p) => p(row)));
        return { data: matched[0] ?? null, error: null };
      },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
    };
    return b;
  }
  return {
    supabase: { from: (t: string) => builder(t), rpc: async () => ({ data: null, error: { message: "unused" } }) },
    createSignedUploadUrl: vi.fn(),
    createSignedDownloadUrl: vi.fn(async () => "https://example.invalid/signed"),
    downloadFileBuffer: vi.fn(),
    getStoredFileMetadata: vi.fn(async () => null),
  };
});

vi.mock("../src/services/email.js", () => ({
  sendSubmissionConfirmation: vi.fn(async () => {}),
  sendOwnerNewSubmissionNotice: vi.fn(async () => {}),
  sendReviewOutcome: vi.fn(async () => "provider-id"),
  sendDeadlineReminder: vi.fn(async () => {}),
}));

vi.mock("../src/middleware/auth.js", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireFirebaseAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("../src/middleware/rateLimiter.js", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    apiLimiter: pass, submissionLimiter: pass, receiptLimiter: pass, reviewLimiter: pass,
    cronLimiter: pass, publicReadLimiter: pass, authLimiter: pass, trackingLimiter: pass,
  };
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

function makeForm(overrides: Row = {}): Row {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    workspace_id: "11111111-1111-1111-1111-111111111111",
    title: "CSC308 Assignment",
    status: "live",
    opens_at: null,
    closes_at: new Date(Date.now() + 86400000).toISOString(),
    duplicate_policy: "unlimited",
    identity_mode: "email_or_registration",
    form_fields: [],
    ...overrides,
  };
}

function trackedSubmission(overrides: Row = {}): Row {
  return {
    reference_number: "SUB-7K4P-9X2M",
    status: "completed",
    submitted_at: "2026-12-10T10:00:00.000Z",
    completed_at: "2026-12-10T10:05:00.000Z",
    submitter_email: "Student@Example.com",
    submitter_registration_number: "FUD/IT/22/001",
    review_status: "reviewed",
    review_feedback: "Good work.",
    reviewed_at: "2026-12-11T10:00:00.000Z",
    score: 18,
    max_score: 20,
    forms: {
      title: "CSC308 Assignment",
      closes_at: "2026-12-12T23:59:00.000Z",
      identity_mode: "email_or_registration",
      workspace: { name: "FUD IT" },
    },
    ...overrides,
  };
}

beforeEach(() => {
  state.form = makeForm();
  state.submissions = [trackedSubmission()];
  state.insertAttempts = 0;
  state.collisionsBeforeSuccess = 0;
});

async function post(path: string, body: Row) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Row };
}

describe("reference format", () => {
  it("generates SUB-XXXX-XXXX from the unambiguous alphabet only", () => {
    expect(REFERENCE_ALPHABET).not.toMatch(/[01OIL]/);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const ref = generateReferenceNumber();
      expect(ref).toMatch(NEW_REFERENCE_RE);
      seen.add(ref);
    }
    expect(seen.size).toBe(2000);
  });

  it("normalizes typed references and keeps legacy STV references working", () => {
    expect(normalizeReference(" sub-7k4p-9x2m ")).toBe("SUB-7K4P-9X2M");
    expect(normalizeReference("SUB7K4P9X2M")).toBe("SUB-7K4P-9X2M");
    expect(normalizeReference("STV-2026-0000123")).toBe("STV-2026-0000123");
    expect(normalizeReference("SUB-0O1I-XXXX")).toBeNull();
    expect(normalizeReference("hello")).toBeNull();
  });
});

describe("identity matching", () => {
  const stored = { email: "Student@Example.com", registrationNumber: "FUD/IT/22/001" };
  it("matches email case-insensitively and reg number ignoring case/spaces/dashes", () => {
    expect(identityMatches("email_or_registration", "student@example.com", stored)).toBe(true);
    expect(identityMatches("email_or_registration", "fud/it/22/001", stored)).toBe(true);
    expect(identityMatches("registration", "FUD IT 22 001", stored)).toBe(true);
    expect(identityMatches("registration", "FUD/IT/22-001", stored)).toBe(true);
  });
  it("respects the lecturer's chosen mode", () => {
    expect(identityMatches("email", "FUD/IT/22/001", stored)).toBe(false);
    expect(identityMatches("registration", "student@example.com", stored)).toBe(false);
    expect(identityMatches("email_or_registration", "other@example.com", stored)).toBe(false);
  });
});

describe("grade rules", () => {
  it("accepts a valid mark on reviewed, rejects invalid combinations", () => {
    expect(parseReviewInput({ outcome: "reviewed", score: 18, max_score: 20 })).toMatchObject({ score: 18, maxScore: 20 });
    expect(parseReviewInput({ outcome: "reviewed" })).toMatchObject({ score: null, maxScore: null });
    expect(() => parseReviewInput({ outcome: "reviewed", score: 21, max_score: 20 })).toThrow();
    expect(() => parseReviewInput({ outcome: "reviewed", score: -1, max_score: 20 })).toThrow();
    expect(() => parseReviewInput({ outcome: "reviewed", score: 10 })).toThrow();
    expect(() => parseReviewInput({ outcome: "rejected", feedback: "No", score: 10, max_score: 20 })).toThrow();
  });

  it("shows the mark only after reviewed", () => {
    const baseRow = {
      reference_number: "SUB-7K4P-9X2M", status: "completed",
      submitted_at: "2026-12-10T10:00:00.000Z", completed_at: null,
      review_feedback: null, reviewed_at: null, score: 18, max_score: 20,
      form_title: "A", closes_at: "2026-12-12T00:00:00.000Z", workspace_name: null,
    };
    expect(buildTrackingView({ ...baseRow, review_status: "pending" }).score).toBeNull();
    expect(buildTrackingView({ ...baseRow, review_status: "needs_correction" }).score).toBeNull();
    expect(buildTrackingView({ ...baseRow, review_status: "reviewed" }).score).toBe(18);
  });
});

describe("POST /track", () => {
  it("returns status, feedback and mark for correct email", async () => {
    const { status, body } = await post("/api/submissions/track", {
      reference: "sub-7k4p-9x2m",
      identity: "student@example.com",
    });
    expect(status).toBe(200);
    expect(body.tracking).toMatchObject({
      reference_number: "SUB-7K4P-9X2M",
      form_title: "CSC308 Assignment",
      review_status: "reviewed",
      feedback: "Good work.",
      score: 18,
      max_score: 20,
    });
    expect(body.tracking).not.toHaveProperty("id");
    expect(body.tracking).not.toHaveProperty("ip_address");
  });

  it("works with registration number and with a legacy reference", async () => {
    const byReg = await post("/api/submissions/track", { reference: "SUB-7K4P-9X2M", identity: "fud/it/22/001" });
    expect(byReg.status).toBe(200);
    state.submissions = [trackedSubmission({ reference_number: "STV-2026-0000123" })];
    const legacy = await post("/api/submissions/track", { reference: "STV-2026-0000123", identity: "student@example.com" });
    expect(legacy.status).toBe(200);
    expect(legacy.body.tracking.reference_number).toBe("STV-2026-0000123");
  });

  it("wrong identity and wrong reference return the identical error (no enumeration)", async () => {
    const wrongIdentity = await post("/api/submissions/track", { reference: "SUB-7K4P-9X2M", identity: "other@example.com" });
    const wrongRef = await post("/api/submissions/track", { reference: "SUB-AAAA-AAAA", identity: "student@example.com" });
    expect(wrongIdentity.status).toBe(404);
    expect(wrongRef.status).toBe(404);
    expect(wrongIdentity.body).toEqual(wrongRef.body);
  });

  it("hides the mark while pending", async () => {
    state.submissions = [trackedSubmission({ review_status: "pending", review_feedback: null, reviewed_at: null })];
    const { body } = await post("/api/submissions/track", { reference: "SUB-7K4P-9X2M", identity: "student@example.com" });
    expect(body.tracking.score).toBeNull();
    expect(body.tracking.feedback).toBeNull();
  });
});

describe("submission identity + reference collision retry", () => {
  it("retries with a fresh reference after a unique-constraint collision, then succeeds", async () => {
    state.collisionsBeforeSuccess = 2;
    const { status, body } = await post("/api/submissions", {
      form_slug: "ABC1234",
      values: {},
      submitter_registration_number: "FUD/IT/22/002",
    });
    expect(status).toBe(201);
    expect(body.reference_number).toMatch(NEW_REFERENCE_RE);
    expect(state.insertAttempts).toBe(3);
  });

  it("enforces the lecturer's identity mode at submission", async () => {
    state.form = makeForm({ identity_mode: "registration" });
    const missing = await post("/api/submissions", { form_slug: "ABC1234", values: {}, submitter_email: "a@b.com" });
    expect(missing.status).toBe(422);
    const ok = await post("/api/submissions", {
      form_slug: "ABC1234",
      values: {},
      submitter_registration_number: "fud/it/22/003",
    });
    expect(ok.status).toBe(201);
    expect(state.submissions.at(-1)?.submitter_registration_number).toBe("FUD/IT/22/003");
  });
});
