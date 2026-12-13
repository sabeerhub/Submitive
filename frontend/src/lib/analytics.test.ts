import { describe, expect, it } from "vitest";
import { normalizeAnalytics } from "./analytics.js";

describe("normalizeAnalytics", () => {
  it("fills defaults for the old-backend shape so the dashboard never blanks", () => {
    const oldShape = {
      daily: [{ date: "2026-12-12", count: 3 }],
      total_submissions: 3,
      total_forms: 1,
      live_forms: 1,
      days: 30,
    };
    const result = normalizeAnalytics(oldShape, 30);
    expect(result.review_status).toEqual({
      pending: 0,
      reviewed: 0,
      needs_correction: 0,
      rejected: 0,
      legacy: 0,
    });
    expect(result.top_forms).toEqual([]);
    expect(result.previous_period_total).toBe(0);
    expect(result.timezone).toBe("UTC");
    expect(result.total_submissions).toBe(3);
    expect(result.pending_review).toEqual({ count: 0, items: [] });
    expect(result.recent_submissions).toEqual([]);
    expect(result.live_quizzes).toBeNull();
  });

  it("keeps the full new-backend shape untouched", () => {
    const full = {
      pending_review: { count: 1, items: [] },
      recent_submissions: [],
      live_quizzes: 2,
      daily: [],
      total_submissions: 5,
      previous_period_total: 2,
      review_status: { pending: 1, reviewed: 2, needs_correction: 1, rejected: 0, legacy: 1 },
      top_forms: [{ form_id: "f1", title: "CSC 308", count: 5 }],
      total_forms: 1,
      live_forms: 1,
      days: 7,
      timezone: "Africa/Lagos",
    };
    expect(normalizeAnalytics(full, 7)).toEqual(full);
  });
});
