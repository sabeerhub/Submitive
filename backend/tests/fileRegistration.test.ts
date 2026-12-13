import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Phase 3E-0 regression tests for POST /api/submissions/:id/files
 * (the public file-registration endpoint).
 *
 * The Supabase client and storage helpers are mocked, so these tests verify
 * the endpoint's server-side decisions (ownership, deadline, limits,
 * storage-derived truth). They do NOT verify live Supabase behaviour.
 */

const WS = "11111111-1111-1111-1111-111111111111";
const FORM = "22222222-2222-2222-2222-222222222222";
const SUB = "33333333-3333-3333-3333-333333333333";
const FIELD = "44444444-4444-4444-4444-444444444444";
const GOOD_PATH = `${WS}/${FORM}/${SUB}/1720000000000-report.pdf`;

const state = vi.hoisted(() => ({
  submission: null as Record<string, unknown> | null,
  fields: [] as Array<Record<string, unknown>>,
  files: [] as Array<Record<string, unknown>>,
  fileCount: 0,
  inserted: [] as Array<{ table: string; row: Record<string, unknown> }>,
  storedMeta: null as { size: number; mimeType: string | null } | null,
  increments: [] as Array<{ workspaceId: string; size: number }>,
  hideFilesFromLookup: false,
}));

vi.mock("../src/config/supabase.js", () => {
  function builder(table: string) {
    const filters: Record<string, unknown> = {};
    let mode: "select" | "insert" = "select";
    let countMode = false;
    let payload: Record<string, unknown> | null = null;

    function finish(single: boolean) {
      if (mode === "insert") {
        const row = { id: "file-new", created_at: new Date().toISOString(), ...payload };
        state.inserted.push({ table, row });
        return { data: row, error: null };
      }
      if (countMode) return { data: null, count: state.fileCount, error: null };
      let rows: Array<Record<string, unknown>> = [];
      if (table === "submissions") rows = state.submission ? [state.submission] : [];
      if (table === "form_fields") {
        rows = state.fields.filter((f) => f.id === filters.id && f.form_id === filters.form_id);
      }
      if (table === "submission_files") {
        rows = (state.hideFilesFromLookup ? [] : state.files).filter(
          (f) =>
            f.submission_id === filters.submission_id &&
            (filters.storage_path === undefined || f.storage_path === filters.storage_path)
        );
      }
      if (single) {
        return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "row not found" } };
      }
      return { data: rows[0] ?? null, error: null };
    }

    const b: Record<string, unknown> = {
      select: (_cols?: string, opts?: { count?: string }) => {
        if (opts?.count) countMode = true;
        return b;
      },
      eq: (k: string, v: unknown) => {
        filters[k] = v;
        return b;
      },
      insert: (row: Record<string, unknown>) => {
        mode = "insert";
        payload = row;
        return b;
      },
      single: () => Promise.resolve(finish(true)),
      maybeSingle: () => Promise.resolve(finish(false)),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(finish(false)).then(res, rej),
    };
    return b;
  }

  return {
    supabase: {
      from: (t: string) => builder(t),
      // Phase 3E-1: fake register_submission_file RPC. It mimics the
      // database function's contract (inserted flag, accounting only on
      // insert, limit error) so endpoint behaviour is testable locally.
      // The real function's atomicity is NOT proven by this mock.
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn !== "register_submission_file") return { data: null, error: { message: `unknown rpc ${fn}` } };
        const existing = state.files.find((f) => f.storage_path === args.p_storage_path);
        if (existing) {
          if (existing.submission_id !== args.p_submission_id) {
            return { data: null, error: { message: "FILE_PATH_CONFLICT: path is already registered" } };
          }
          return { data: { file: existing, inserted: false }, error: null };
        }
        if (state.fileCount >= (args.p_max_files as number)) {
          return { data: null, error: { message: "FILE_LIMIT_REACHED: maximum files reached" } };
        }
        const row = {
          id: "file-new",
          submission_id: args.p_submission_id,
          field_id: args.p_field_id,
          storage_path: args.p_storage_path,
          original_name: args.p_original_name,
          mime_type: args.p_mime_type,
          size_bytes: args.p_size_bytes,
        };
        state.inserted.push({ table: "submission_files", row });
        state.files.push(row);
        state.increments.push({ workspaceId: WS, size: args.p_size_bytes as number });
        return { data: { file: row, inserted: true }, error: null };
      },
    },
    createSignedUploadUrl: vi.fn(),
    createSignedDownloadUrl: vi.fn(async () => "https://example.invalid/signed"),
    downloadFileBuffer: vi.fn(),
    getStoredFileMetadata: vi.fn(async () => state.storedMeta),
    incrementWorkspaceStorage: vi.fn(async (workspaceId: string, size: number) => {
      state.increments.push({ workspaceId, size });
    }),
  };
});

vi.mock("../src/services/email.js", () => ({
  sendSubmissionConfirmation: vi.fn(async () => {}),
  sendOwnerNewSubmissionNotice: vi.fn(async () => {}),
}));

vi.mock("../src/middleware/auth.js", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireFirebaseAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("../src/middleware/rateLimiter.js", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { apiLimiter: pass, submissionLimiter: pass, receiptLimiter: pass, reviewLimiter: pass, cronLimiter: pass, publicReadLimiter: pass, authLimiter: pass, trackingLimiter: pass, trackingLimiter: pass };
});

import { submissionsRouter } from "../src/routes/submissions.js";
import { errorHandler } from "../src/middleware/errorHandler.js";

function openForm(overrides: Record<string, unknown> = {}) {
  return {
    status: "live",
    opens_at: null,
    closes_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    max_upload_size_mb: 50,
    max_files: 5,
    allowed_file_types: ["pdf", "png"],
    ...overrides,
  };
}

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

beforeEach(() => {
  state.submission = { id: SUB, form_id: FORM, workspace_id: WS, forms: openForm() };
  state.fields = [{ id: FIELD, form_id: FORM, field_type: "file_upload" }];
  state.files = [];
  state.fileCount = 0;
  state.inserted = [];
  state.storedMeta = { size: 2048, mimeType: "application/pdf" };
  state.increments = [];
  state.hideFilesFromLookup = false;
});

async function register(body: Record<string, unknown>) {
  const res = await fetch(`${base}/api/submissions/${SUB}/files`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

const validBody = {
  field_id: FIELD,
  path: GOOD_PATH,
  original_name: "report.pdf",
  mime_type: "application/pdf",
  size_bytes: 2048,
};

describe("POST /api/submissions/:id/files (hardened)", () => {
  it("rejects a path pointing at another workspace's folder", async () => {
    const foreign = `99999999-9999-9999-9999-999999999999/${FORM}/${SUB}/1720000000000-report.pdf`;
    const res = await register({ ...validBody, path: foreign });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
    expect(state.increments).toHaveLength(0);
  });

  it("rejects path traversal inside the submission folder", async () => {
    const res = await register({ ...validBody, path: `${WS}/${FORM}/${SUB}/../../secret.pdf` });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects registration after the deadline has passed", async () => {
    state.submission = {
      id: SUB,
      form_id: FORM,
      workspace_id: WS,
      forms: openForm({ closes_at: new Date(Date.now() - 60_000).toISOString() }),
    };
    const res = await register(validBody);
    expect(res.status).toBe(403);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects a path whose object does not exist in storage", async () => {
    state.storedMeta = null;
    const res = await register(validBody);
    expect(res.status).toBe(404);
    expect(state.inserted).toHaveLength(0);
    expect(state.increments).toHaveLength(0);
  });

  it("derives size and MIME from storage, ignoring the client's claims", async () => {
    const res = await register({ ...validBody, size_bytes: 1, mime_type: "text/html" });
    expect(res.status).toBe(201);
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0].row.size_bytes).toBe(2048);
    expect(state.inserted[0].row.mime_type).toBe("application/pdf");
    expect(state.increments).toEqual([{ workspaceId: WS, size: 2048 }]);
  });

  it("rejects when the real stored size exceeds the form limit", async () => {
    state.storedMeta = { size: 60 * 1024 * 1024, mimeType: "application/pdf" };
    const res = await register({ ...validBody, size_bytes: 10 });
    expect(res.status).toBe(422);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects when the form's max file count is already reached", async () => {
    state.fileCount = 5;
    const res = await register(validBody);
    expect(res.status).toBe(422);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects a field_id that belongs to a different form", async () => {
    state.fields = [{ id: FIELD, form_id: "55555555-5555-5555-5555-555555555555" }];
    const res = await register(validBody);
    expect(res.status).toBe(422);
    expect(state.inserted).toHaveLength(0);
  });

  it("treats re-registering the same path as an idempotent success (no double accounting)", async () => {
    state.files = [{ id: "file-1", submission_id: SUB, storage_path: GOOD_PATH }];
    const res = await register(validBody);
    expect(res.status).toBe(200);
    expect(state.inserted).toHaveLength(0);
    expect(state.increments).toHaveLength(0);
  });

  it("registers a legitimate upload (201) with the verified storage size", async () => {
    const res = await register(validBody);
    expect(res.status).toBe(201);
    expect(state.inserted[0].row.storage_path).toBe(GOOD_PATH);
    expect(state.inserted[0].row.size_bytes).toBe(2048);
  });

  // Phase 3E-1 (D7): encoded/control/dot-segment paths are refused at the
  // application layer before any storage lookup.
  it("rejects percent-encoded traversal in the path remainder", async () => {
    const res = await register({ ...validBody, path: `${WS}/${FORM}/${SUB}/%2e%2e%2fsecret.pdf` });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects any percent sign in the path remainder", async () => {
    const res = await register({ ...validBody, path: `${WS}/${FORM}/${SUB}/100%25-report.pdf` });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects control characters in the path remainder", async () => {
    const res = await register({ ...validBody, path: `${WS}/${FORM}/${SUB}/report\u0001.pdf` });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
  });

  it("rejects a '.' path segment", async () => {
    const res = await register({ ...validBody, path: `${WS}/${FORM}/${SUB}/./report.pdf` });
    expect(res.status).toBe(400);
    expect(state.inserted).toHaveLength(0);
  });

  it("returns 200 without double accounting when the atomic register loses a same-path race", async () => {
    // The winner's row exists but the endpoint's early lookup misses it
    // (the race window); the atomic RPC must return it with 200 and no
    // second accounting increment.
    state.files = [{ id: "file-1", submission_id: SUB, storage_path: GOOD_PATH }];
    state.hideFilesFromLookup = true;
    const res = await register(validBody);
    expect(res.status).toBe(200);
    expect(state.increments).toHaveLength(0);
  });
});
