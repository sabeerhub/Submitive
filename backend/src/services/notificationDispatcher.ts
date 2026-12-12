/**
 * Phase 3E-1 notification dispatcher core (D5/D8).
 *
 * Jobs are created in the same Postgres transaction as the review and its
 * audit row (apply_review), then claimed atomically by
 * claim_notification_jobs (SKIP LOCKED, stale-processing reclaim,
 * 12-hour dead-letter). This module owns what happens after the claim:
 * send via Resend with a stable idempotency key (the job id), then mark
 * sent / schedule a retry with backoff / dead-letter.
 *
 * Delivery honesty: this is at-least-once dispatch with provider-side
 * deduplication. The 12-hour dead-letter ceiling keeps every retry
 * inside Resend's 24-hour idempotency-key window, so a retry after a
 * crash cannot produce a second email. Exactly-once email does not exist.
 *
 * Dependencies are injected so the retry logic is unit-testable with a
 * mocked sender/store; cron.ts wires the real Supabase/Resend versions.
 */

export interface NotificationJob {
  id: string;
  audit_id: string;
  submission_id: string;
  workspace_id: string;
  kind: string;
  recipient_email: string;
  payload: {
    form_title?: string;
    reference_number?: string;
    outcome?: string;
    feedback?: string | null;
    score?: number | null;
    max_score?: number | null;
  };
  status: string;
  attempts: number;
  next_attempt_at: string;
  locked_at: string | null;
  created_at: string;
}

export interface DispatcherDeps {
  claimJobs: (limit: number) => Promise<NotificationJob[]>;
  /** Sends one job; resolves with the provider message id. Throws on failure. */
  sendJob: (job: NotificationJob) => Promise<string>;
  markSent: (job: NotificationJob, providerMessageId: string) => Promise<void>;
  markFailed: (job: NotificationJob, state: FailureState) => Promise<void>;
  /** Returns an unprocessed claimed job to pending without burning an attempt. */
  releaseJob: (job: NotificationJob) => Promise<void>;
  now?: () => Date;
}

export interface FailureState {
  status: "pending" | "dead_letter";
  nextAttemptAt: string;
  lastError: string;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  retryScheduled: number;
  deadLettered: number;
  released: number;
}

/** Backoff after failure #1..#5+ : 1m, 5m, 15m, 1h, then 4h steps. */
export const RETRY_DELAYS_SECONDS = [60, 300, 900, 3600, 14400] as const;

/** D8: stop retrying ~12 hours after the job was created. */
export const DEAD_LETTER_AFTER_MS = 12 * 60 * 60 * 1000;

/** Stop hammering a broken provider inside one dispatcher run. */
export const MAX_CONSECUTIVE_FAILURES = 3;

export function retryDelaySeconds(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), RETRY_DELAYS_SECONDS.length) - 1;
  return RETRY_DELAYS_SECONDS[index];
}

export function failureState(job: NotificationJob, now: Date, error: unknown): FailureState {
  const createdMs = new Date(job.created_at).getTime();
  const deadlineMs = createdMs + DEAD_LETTER_AFTER_MS;
  const nextAttemptMs = now.getTime() + retryDelaySeconds(job.attempts) * 1000;
  const lastError = error instanceof Error ? error.message : String(error);
  // Dead-letter when the ceiling has passed, or when the next retry would
  // land beyond it (a retry after the idempotency window could duplicate).
  if (now.getTime() >= deadlineMs || nextAttemptMs > deadlineMs) {
    return { status: "dead_letter", nextAttemptAt: now.toISOString(), lastError };
  }
  return { status: "pending", nextAttemptAt: new Date(nextAttemptMs).toISOString(), lastError };
}

export async function dispatchNotificationJobs(
  deps: DispatcherDeps,
  limit = 20
): Promise<DispatchSummary> {
  const now = deps.now ?? (() => new Date());
  const jobs = await deps.claimJobs(limit);
  const summary: DispatchSummary = {
    claimed: jobs.length,
    sent: 0,
    retryScheduled: 0,
    deadLettered: 0,
    released: 0,
  };

  let consecutiveFailures = 0;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];

    // Circuit breaker: if the provider is failing repeatedly, release the
    // rest of this batch untouched instead of burning their attempts.
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      for (const remaining of jobs.slice(i)) {
        try {
          await deps.releaseJob(remaining);
          summary.released++;
        } catch (err) {
          // A failed release leaves the job 'processing'; the claim
          // function's stale reclaim recovers it after 10 minutes.
          console.error(`[notifications] failed to release job ${remaining.id}:`, err);
        }
      }
      break;
    }

    try {
      const providerMessageId = await deps.sendJob(job);
      try {
        await deps.markSent(job, providerMessageId);
      } catch (err) {
        // The email went out but recording it failed. The job stays
        // 'processing', gets reclaimed, and the retry is deduplicated by
        // Resend via the same idempotency key — not a second email.
        console.error(`[notifications] sent job ${job.id} but could not mark it sent:`, err);
      }
      summary.sent++;
      consecutiveFailures = 0;
    } catch (err) {
      consecutiveFailures++;
      const state = failureState(job, now(), err);
      try {
        await deps.markFailed(job, state);
      } catch (markErr) {
        console.error(`[notifications] failed to record failure for job ${job.id}:`, markErr);
      }
      if (state.status === "dead_letter") summary.deadLettered++;
      else summary.retryScheduled++;
    }
  }

  return summary;
}
