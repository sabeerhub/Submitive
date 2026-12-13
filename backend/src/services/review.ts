import { z } from "zod";
import { AppError } from "../middleware/errorHandler.js";

/**
 * Phase 3E-1 review rules, kept pure so they are unit-testable without a
 * database. The same rules are enforced again inside the apply_review
 * Postgres function — this layer gives clean HTTP errors, the database
 * layer is the one that cannot be bypassed.
 *
 * Approved decisions: D1 owner/admin reviewers only (enforced in
 * authorization.ts + apply_review), D2 legacy NULL reviews directly to an
 * outcome, D3 feedback REQUIRED for rejected and needs_correction.
 */

export const REVIEW_OUTCOMES = ["reviewed", "needs_correction", "rejected"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export const REVIEW_STATUSES = ["pending", ...REVIEW_OUTCOMES] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const reviewBodySchema = z.object({
  outcome: z.enum(REVIEW_OUTCOMES),
  feedback: z.string().max(2000).optional(),
  // Optional mark, only with outcome 'reviewed'. Both or neither.
  score: z.number().finite().optional(),
  max_score: z.number().finite().optional(),
});

export interface ReviewInput {
  outcome: ReviewOutcome;
  /** Trimmed; null when absent/blank. Required for rejected/needs_correction. */
  feedback: string | null;
  /** Optional mark; null unless the lecturer graded a reviewed submission. */
  score: number | null;
  maxScore: number | null;
}

export function parseReviewInput(body: unknown): ReviewInput {
  const parsed = reviewBodySchema.parse(body);
  const feedback = parsed.feedback?.trim() ? parsed.feedback.trim() : null;
  if ((parsed.outcome === "rejected" || parsed.outcome === "needs_correction") && !feedback) {
    throw new AppError(
      parsed.outcome === "rejected"
        ? "Feedback is required when rejecting a submission, so the submitter knows why."
        : "Feedback is required when asking for a correction, so the submitter knows what to fix.",
      422
    );
  }
  const hasScore = parsed.score !== undefined;
  const hasMax = parsed.max_score !== undefined;
  if (hasScore !== hasMax) {
    throw new AppError("Enter both the score and the maximum score, or leave both empty.", 422);
  }
  let score: number | null = null;
  let maxScore: number | null = null;
  if (hasScore && hasMax) {
    if (parsed.outcome !== "reviewed") {
      throw new AppError("A mark can only be given when marking a submission as reviewed.", 422);
    }
    if (parsed.max_score! <= 0) {
      throw new AppError("Maximum score must be greater than zero.", 422);
    }
    if (parsed.score! < 0 || parsed.score! > parsed.max_score!) {
      throw new AppError("Score must be between 0 and the maximum score.", 422);
    }
    score = parsed.score!;
    maxScore = parsed.max_score!;
  }
  return { outcome: parsed.outcome, feedback, score, maxScore };
}

/** Idempotency-Key header: optional, bounded, printable ASCII only. */
export function parseIdempotencyKey(header: string | string[] | undefined): string | null {
  if (header === undefined) return null;
  const value = Array.isArray(header) ? header[0] : header;
  if (!value || value.length > 200 || !/^[\x21-\x7e]+$/.test(value)) {
    throw new AppError("Invalid Idempotency-Key header.", 400);
  }
  return value;
}

/** Maps apply_review's stable REVIEW_* error codes to HTTP errors. */
export function mapReviewRpcError(message: string): AppError {
  if (message.includes("REVIEW_NOT_FOUND")) return new AppError("Not found", 404);
  if (message.includes("REVIEW_FORBIDDEN")) {
    return new AppError("Only workspace owners and admins can review submissions.", 403);
  }
  if (message.includes("REVIEW_NOT_COMPLETED")) {
    return new AppError("This submission is not finished yet, so it cannot be reviewed.", 409);
  }
  if (message.includes("REVIEW_ALREADY_REVIEWED")) {
    return new AppError("This submission has already been reviewed.", 409);
  }
  if (message.includes("REVIEW_FEEDBACK_REQUIRED")) {
    return new AppError("Feedback is required for this review outcome.", 422);
  }
  if (message.includes("REVIEW_GRADE_INVALID")) {
    return new AppError("Score must be between 0 and the maximum score, and only on a reviewed submission.", 422);
  }
  if (message.includes("REVIEW_INVALID_OUTCOME")) {
    return new AppError("Invalid review outcome.", 422);
  }
  return new AppError(message, 500);
}
