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
