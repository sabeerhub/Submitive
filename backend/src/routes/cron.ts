import { Router, type Request } from "express";
import { timingSafeEqual } from "node:crypto";
import { supabase } from "../config/supabase.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError } from "../middleware/errorHandler.js";
import { cronLimiter } from "../middleware/rateLimiter.js";
import { sendDeadlineReminder, sendReviewOutcome } from "../services/email.js";
import { prefEnabled } from "../services/settings.js";
import {
  dispatchNotificationJobs,
  type NotificationJob,
} from "../services/notificationDispatcher.js";

export const cronRouter = Router();

/**
 * Cron endpoints are not triggered by anything inside this app — Render's
 * free tier has no built-in scheduler. Point an external pinger (e.g.
 * cron-job.org, free) at them with header `x-cron-secret: <CRON_SECRET>`
 * matching the value set in this service's environment variables.
 * Both endpoints sit behind cronLimiter (30 requests/min/IP).
 */
function assertCronSecret(req: Request): void {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers["x-cron-secret"];
  if (!secret || typeof provided !== "string") {
    throw new AppError("Unauthorized", 401);
  }
  const expected = Buffer.from(secret);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new AppError("Unauthorized", 401);
  }
}

/**
 * POST /api/cron/deadline-reminders?hours=24
 *
 * Finds live forms closing within the given window that haven't already
 * been reminded about (reminder_sent_at is null), emails the workspace
 * owner once, and marks reminder_sent_at so it's never sent twice.
 */
cronRouter.post(
  "/deadline-reminders",
  cronLimiter,
  asyncHandler(async (req, res) => {
    assertCronSecret(req);

    const hours = Math.min(Math.max(Number(req.query.hours ?? 24), 1), 168);
    const windowEnd = new Date(Date.now() + hours * 60 * 60 * 1000);

    const { data: forms, error } = await supabase
      .from("forms")
      .select("id, title, closes_at, workspace:workspaces(name, owner:owners!owner_id(email, notification_prefs))")
      .eq("status", "live")
      .is("reminder_sent_at", null)
      .lte("closes_at", windowEnd.toISOString())
      .gte("closes_at", new Date().toISOString());
    if (error) throw new AppError(error.message, 500);

    let sent = 0;
    for (const form of forms ?? []) {
      const ownerEmail = (form as any).workspace?.owner?.email;
      if (ownerEmail && prefEnabled((form as any).workspace?.owner?.notification_prefs, "deadline_email")) {
        try {
          await sendDeadlineReminder({ to: ownerEmail, formTitle: form.title, closesAt: form.closes_at });
          sent++;
        } catch (err) {
          console.error(`[cron] reminder email failed for form ${form.id}:`, err);
          continue; // don't mark reminder_sent_at if the email actually failed
        }
      }
      await supabase.from("forms").update({ reminder_sent_at: new Date().toISOString() }).eq("id", form.id);
    }

    res.json({ checked: forms?.length ?? 0, sent });
  })
);

/**
 * POST /api/cron/notification-jobs — Phase 3E-1 outbox dispatcher (D5).
 *
 * Ping this every few minutes. Each run claims up to 20 due review-email
 * jobs atomically (claim_notification_jobs: SKIP LOCKED, crashed-job
 * reclaim after 10 minutes, dead-letter after ~12 hours per D8), sends
 * each through Resend with the job id as the stable idempotency key, and
 * records sent/retry/dead-letter outcomes. Updates are guarded by the
 * claimed locked_at so a reclaimed job can never be overwritten by a
 * stale dispatcher run.
 */
cronRouter.post(
  "/notification-jobs",
  cronLimiter,
  asyncHandler(async (req, res) => {
    assertCronSecret(req);

    const summary = await dispatchNotificationJobs({
      claimJobs: async (limit) => {
        const { data, error } = await supabase.rpc("claim_notification_jobs", { p_limit: limit });
        if (error) throw new AppError(error.message, 500);
        return (data ?? []) as NotificationJob[];
      },
      sendJob: (job) =>
        sendReviewOutcome({
          to: job.recipient_email,
          formTitle: job.payload.form_title ?? "your submission",
          referenceNumber: job.payload.reference_number ?? "",
          outcome: job.payload.outcome ?? "reviewed",
          feedback: job.payload.feedback ?? null,
          score: job.payload.score ?? null,
          maxScore: job.payload.max_score ?? null,
          idempotencyKey: job.id,
        }),
      markSent: async (job, providerMessageId) => {
        const { error } = await supabase
          .from("notification_jobs")
          .update({
            status: "sent",
            provider_message_id: providerMessageId,
            sent_at: new Date().toISOString(),
            locked_at: null,
            last_error: null,
          })
          .eq("id", job.id)
          .eq("status", "processing")
          .eq("locked_at", job.locked_at);
        if (error) throw error;
      },
      markFailed: async (job, state) => {
        const { error } = await supabase
          .from("notification_jobs")
          .update({
            status: state.status,
            next_attempt_at: state.nextAttemptAt,
            locked_at: null,
            last_error: state.lastError.slice(0, 1000),
          })
          .eq("id", job.id)
          .eq("status", "processing")
          .eq("locked_at", job.locked_at);
        if (error) throw error;
      },
      releaseJob: async (job) => {
        const { error } = await supabase
          .from("notification_jobs")
          .update({
            status: "pending",
            locked_at: null,
            attempts: Math.max(0, job.attempts - 1),
            next_attempt_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          })
          .eq("id", job.id)
          .eq("status", "processing")
          .eq("locked_at", job.locked_at);
        if (error) throw error;
      },
    });

    res.json(summary);
  })
);
