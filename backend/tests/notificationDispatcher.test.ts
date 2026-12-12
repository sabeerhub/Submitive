import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  dispatchNotificationJobs,
  failureState,
  retryDelaySeconds,
  type NotificationJob,
} from "../src/services/notificationDispatcher.js";

/**
 * Phase 3E-1 dispatcher tests. The sender and store are injected fakes —
 * these prove retry/backoff/dead-letter/breaker decisions, not live
 * Resend or Supabase behaviour. The cron endpoint test mocks both too.
 */

function job(overrides: Partial<NotificationJob> = {}): NotificationJob {
  return {
    id: "job-1",
    audit_id: "audit-1",
    submission_id: "sub-1",
    workspace_id: "ws-1",
    kind: "submission_review",
    recipient_email: "student@example.com",
    payload: { form_title: "Assignment", reference_number: "STV-1", outcome: "rejected", feedback: "Late." },
    status: "processing",
    attempts: 1,
    next_attempt_at: new Date().toISOString(),
    locked_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("retry schedule (D8)", () => {
  it("backs off 1m, 5m, 15m, 1h, then 4h steps", () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelaySeconds)).toEqual([60, 300, 900, 3600, 14400, 14400]);
  });

  it("schedules a retry inside the 12-hour ceiling", () => {
    const created = new Date("2026-12-12T00:00:00Z");
    const state = failureState(
      job({ created_at: created.toISOString(), attempts: 2 }),
      new Date("2026-12-12T00:10:00Z"),
      new Error("provider down")
    );
    expect(state.status).toBe("pending");
    expect(state.nextAttemptAt).toBe("2026-12-12T00:15:00.000Z");
    expect(state.lastError).toBe("provider down");
  });

  it("dead-letters when the next retry would pass 12 hours", () => {
    const state = failureState(
      job({ created_at: "2026-12-12T00:00:00Z", attempts: 5 }),
      new Date("2026-12-12T09:00:00Z"),
      new Error("still down")
    );
    expect(state.status).toBe("dead_letter");
  });

  it("dead-letters a job already older than 12 hours", () => {
    const state = failureState(
      job({ created_at: "2026-12-11T00:00:00Z", attempts: 1 }),
      new Date("2026-12-12T00:00:01Z"),
      new Error("too late")
    );
    expect(state.status).toBe("dead_letter");
  });
});

describe("dispatchNotificationJobs", () => {
  it("sends and marks sent with the provider id", async () => {
    const markSent = vi.fn(async () => {});
    const summary = await dispatchNotificationJobs({
      claimJobs: async () => [job()],
      sendJob: async () => "resend-id-1",
      markSent,
      markFailed: vi.fn(async () => {}),
      releaseJob: vi.fn(async () => {}),
    });
    expect(summary).toEqual({ claimed: 1, sent: 1, retryScheduled: 0, deadLettered: 0, released: 0 });
    expect(markSent).toHaveBeenCalledWith(expect.objectContaining({ id: "job-1" }), "resend-id-1");
  });

  it("schedules a retry on send failure instead of losing the job", async () => {
    const markFailed = vi.fn(async () => {});
    const summary = await dispatchNotificationJobs({
      claimJobs: async () => [job()],
      sendJob: async () => {
        throw new Error("Resend send failed: rate limited");
      },
      markSent: vi.fn(async () => {}),
      markFailed,
      releaseJob: vi.fn(async () => {}),
    });
    expect(summary.retryScheduled).toBe(1);
    expect(markFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: "job-1" }),
      expect.objectContaining({ status: "pending", lastError: "Resend send failed: rate limited" })
    );
  });

  it("stops after 3 consecutive failures and releases the rest untouched", async () => {
    const releaseJob = vi.fn(async () => {});
    const jobs = [1, 2, 3, 4, 5].map((n) => job({ id: `job-${n}` }));
    const summary = await dispatchNotificationJobs({
      claimJobs: async () => jobs,
      sendJob: async () => {
        throw new Error("provider down");
      },
      markSent: vi.fn(async () => {}),
      markFailed: vi.fn(async () => {}),
      releaseJob,
    });
    expect(summary.claimed).toBe(5);
    expect(summary.retryScheduled).toBe(3);
    expect(summary.released).toBe(2);
    expect(releaseJob).toHaveBeenCalledTimes(2);
  });
});

// --- Cron endpoint wiring (mocked Supabase + email) ---

const cronState = vi.hoisted(() => ({
  claimed: [] as Array<Record<string, any>>,
  updates: [] as Array<Record<string, any>>,
  sentWith: [] as Array<Record<string, any>>,
}));

vi.mock("../src/config/supabase.js", () => ({
  supabase: {
    rpc: async (fn: string) =>
      fn === "claim_notification_jobs"
        ? { data: cronState.claimed, error: null }
        : { data: null, error: { message: `unknown rpc ${fn}` } },
    from: () => {
      const b: Record<string, any> = {
        update: (row: Record<string, any>) => {
          cronState.updates.push(row);
          return b;
        },
        eq: () => b,
        then: (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res),
      };
      return b;
    },
  },
}));

vi.mock("../src/services/email.js", () => ({
  sendDeadlineReminder: vi.fn(async () => {}),
  sendReviewOutcome: vi.fn(async (params: Record<string, any>) => {
    cronState.sentWith.push(params);
    return "resend-id-9";
  }),
}));

vi.mock("../src/middleware/rateLimiter.js", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { apiLimiter: pass, submissionLimiter: pass, receiptLimiter: pass, reviewLimiter: pass, cronLimiter: pass, publicReadLimiter: pass, authLimiter: pass, trackingLimiter: pass, trackingLimiter: pass };
});

import { cronRouter } from "../src/routes/cron.js";
import { errorHandler } from "../src/middleware/errorHandler.js";

describe("POST /api/cron/notification-jobs", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    process.env.CRON_SECRET = "test-cron-secret";
    const app = express();
    app.use(express.json());
    app.use("/api/cron", cronRouter);
    app.use(errorHandler);
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    delete process.env.CRON_SECRET;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    cronState.claimed = [];
    cronState.updates = [];
    cronState.sentWith = [];
  });

  it("rejects calls without the cron secret", async () => {
    const res = await fetch(`${base}/api/cron/notification-jobs`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("claims, sends with the job id as idempotency key, and marks sent", async () => {
    cronState.claimed = [job({ id: "job-42" })];
    const res = await fetch(`${base}/api/cron/notification-jobs`, {
      method: "POST",
      headers: { "x-cron-secret": "test-cron-secret" },
    });
    const json = (await res.json()) as Record<string, any>;
    expect(res.status).toBe(200);
    expect(json).toEqual({ claimed: 1, sent: 1, retryScheduled: 0, deadLettered: 0, released: 0 });
    expect(cronState.sentWith[0].idempotencyKey).toBe("job-42");
    expect(cronState.sentWith[0].to).toBe("student@example.com");
    expect(cronState.updates[0].status).toBe("sent");
    expect(cronState.updates[0].provider_message_id).toBe("resend-id-9");
  });
});
