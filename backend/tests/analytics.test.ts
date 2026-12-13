import { describe, expect, it } from "vitest";
import {
  bucketDaily,
  dashboardSubmission,
  dateKeyInTimeZone,
  isValidTimeZone,
  reviewBreakdown,
  topForms,
  type AnalyticsSubmissionRow,
} from "../src/services/analytics.js";

function row(partial: Partial<AnalyticsSubmissionRow>): AnalyticsSubmissionRow {
  return {
    submitted_at: "2026-12-12T10:00:00.000Z",
    form_id: "form-1",
    status: "completed",
    review_status: "pending",
    ...partial,
  };
}

describe("timezone bucketing", () => {
  it("validates IANA timezones", () => {
    expect(isValidTimeZone("Africa/Lagos")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });

  it("puts a 23:30 UTC submission on the next day in Lagos (UTC+1)", () => {
    const instant = new Date("2026-12-11T23:30:00.000Z");
    expect(dateKeyInTimeZone(instant, "UTC")).toBe("2026-12-11");
    expect(dateKeyInTimeZone(instant, "Africa/Lagos")).toBe("2026-12-12");
  });

  it("buckets into the Lagos calendar day and keeps honest zero days", () => {
    const now = new Date("2026-12-12T12:00:00.000Z");
    const result = bucketDaily(
      [row({ submitted_at: "2026-12-11T23:30:00.000Z" })],
      7,
      "Africa/Lagos",
      now
    );
    expect(result.daily).toHaveLength(7);
    expect(result.daily[6]).toEqual({ date: "2026-12-12", count: 1 });
    expect(result.daily.slice(0, 6).every((d) => d.count === 0)).toBe(true);
    expect(result.total_submissions).toBe(1);
  });

  it("counts the previous equal-length period separately", () => {
    const now = new Date("2026-12-12T12:00:00.000Z");
    const result = bucketDaily(
      [
        row({ submitted_at: "2026-12-12T09:00:00.000Z" }), // current
        row({ submitted_at: "2026-12-04T09:00:00.000Z" }), // previous 7d window
        row({ submitted_at: "2026-11-01T09:00:00.000Z" }), // older — neither
      ],
      7,
      "Africa/Lagos",
      now
    );
    expect(result.total_submissions).toBe(1);
    expect(result.previous_period_total).toBe(1);
    expect(result.currentRows).toHaveLength(1);
  });

  it("ignores unparseable timestamps instead of inventing a bucket", () => {
    const now = new Date("2026-12-12T12:00:00.000Z");
    const result = bucketDaily([row({ submitted_at: "not-a-date" })], 7, "UTC", now);
    expect(result.total_submissions).toBe(0);
    expect(result.daily.every((d) => d.count === 0)).toBe(true);
  });
});

describe("review breakdown", () => {
  it("counts completed submissions by review state, legacy separate", () => {
    const breakdown = reviewBreakdown([
      row({ review_status: "pending" }),
      row({ review_status: "pending" }),
      row({ review_status: "reviewed" }),
      row({ review_status: "needs_correction" }),
      row({ review_status: "rejected" }),
      row({ review_status: null }),
      row({ review_status: "pending", status: "submitted" }), // unfinished — excluded
    ]);
    expect(breakdown).toEqual({
      pending: 2,
      reviewed: 1,
      needs_correction: 1,
      rejected: 1,
      legacy: 1,
    });
  });

  it("returns real zeros for no rows", () => {
    expect(reviewBreakdown([])).toEqual({
      pending: 0,
      reviewed: 0,
      needs_correction: 0,
      rejected: 0,
      legacy: 0,
    });
  });
});

describe("top forms", () => {
  it("ranks by count, resolves titles, and caps at the limit", () => {
    const titles = new Map([
      ["a", "Assignment One"],
      ["b", "Project Proposal"],
    ]);
    const rows = [
      row({ form_id: "a" }),
      row({ form_id: "b" }),
      row({ form_id: "b" }),
      row({ form_id: "b" }),
      row({ form_id: "missing-title" }),
    ];
    expect(topForms(rows, titles, 2)).toEqual([
      { form_id: "b", title: "Project Proposal", count: 3 },
      { form_id: "a", title: "Assignment One", count: 1 },
    ]);
    expect(topForms(rows, titles)[2].title).toBe("Untitled request");
    expect(topForms([], titles)).toEqual([]);
  });
});

describe("dashboardSubmission", () => {
  it("resolves the form title and keeps real submitter identity", () => {
    const item = dashboardSubmission(
      {
        id: "sub-1", form_id: "form-1", reference_number: "SUB-AAAA-BBBB",
        submitter_name: "Amina", submitter_email: null,
        submitter_registration_number: "FUD/IT/001", status: "completed",
        review_status: "pending", submitted_at: "2026-12-12T10:00:00.000Z",
      },
      new Map([["form-1", "CSC 308 Assignment"]])
    );
    expect(item.form_title).toBe("CSC 308 Assignment");
    expect(item.submitter_registration_number).toBe("FUD/IT/001");
    expect(item.review_status).toBe("pending");
  });
});
