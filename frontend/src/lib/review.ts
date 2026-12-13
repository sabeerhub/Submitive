/**
 * Phase 3E-1 review rules for the dashboard UI. Pure helpers so they are
 * unit-testable; the backend and the database enforce the same rules —
 * this layer only gives the lecturer immediate, plain feedback.
 */

export type ReviewOutcome = "reviewed" | "needs_correction" | "rejected";
export type ReviewStatus = "pending" | ReviewOutcome;

export const REVIEW_FILTERS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "reviewed", label: "Reviewed" },
  { value: "needs_correction", label: "Needs correction" },
  { value: "rejected", label: "Rejected" },
];

export function reviewStatusLabel(status: ReviewStatus | null | undefined): string {
  switch (status) {
    case "pending":
      return "Pending review";
    case "reviewed":
      return "Reviewed";
    case "needs_correction":
      return "Needs correction";
    case "rejected":
      return "Rejected";
    default:
      // NULL = submitted before the review era (legacy).
      return "Not reviewed yet";
  }
}

/** Feedback is required for rejected and needs correction (decision D3). */
export function feedbackRequired(outcome: ReviewOutcome): boolean {
  return outcome === "rejected" || outcome === "needs_correction";
}

export function validateReview(outcome: ReviewOutcome, feedback: string): string | null {
  if (feedbackRequired(outcome) && !feedback.trim()) {
    return outcome === "rejected"
      ? "Write the reason for rejecting, so the submitter knows why."
      : "Write what needs to be corrected, so the submitter knows what to fix.";
  }
  if (feedback.length > 2000) {
    return "Feedback is too long. Keep it under 2000 characters.";
  }
  return null;
}

/** Optional mark rules, mirroring backend review.ts. Empty strings = no mark. */
export function validateGrade(outcome: ReviewOutcome, score: string, maxScore: string): string | null {
  const hasScore = score.trim() !== "";
  const hasMax = maxScore.trim() !== "";
  if (!hasScore && !hasMax) return null;
  if (hasScore !== hasMax) return "Enter both the score and the maximum score, or leave both empty.";
  if (outcome !== "reviewed") return "A mark can only be given when marking a submission as reviewed.";
  const s = Number(score);
  const m = Number(maxScore);
  if (!Number.isFinite(s) || !Number.isFinite(m)) return "Score and maximum score must be numbers.";
  if (m <= 0) return "Maximum score must be greater than zero.";
  if (s < 0 || s > m) return "Score must be between 0 and the maximum score.";
  return null;
}
