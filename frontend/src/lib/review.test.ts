import { describe, expect, it } from "vitest";
import { feedbackRequired, reviewStatusLabel, validateGrade, validateReview } from "./review.js";

describe("review rules (Phase 3E-1)", () => {
  it("requires feedback for rejected and needs correction, not reviewed (D3)", () => {
    expect(feedbackRequired("rejected")).toBe(true);
    expect(feedbackRequired("needs_correction")).toBe(true);
    expect(feedbackRequired("reviewed")).toBe(false);
  });

  it("blocks blank feedback where it is required, in plain words", () => {
    expect(validateReview("rejected", "")).toContain("reason for rejecting");
    expect(validateReview("needs_correction", "   ")).toContain("what to fix");
    expect(validateReview("rejected", "Wrong course.")).toBeNull();
    expect(validateReview("reviewed", "")).toBeNull();
  });

  it("caps feedback length", () => {
    expect(validateReview("reviewed", "x".repeat(2001))).toContain("too long");
  });

  it("validates the optional mark", () => {
    expect(validateGrade("reviewed", "", "")).toBeNull();
    expect(validateGrade("reviewed", "18", "20")).toBeNull();
    expect(validateGrade("reviewed", "21", "20")).toContain("between 0");
    expect(validateGrade("reviewed", "18", "")).toContain("both");
    expect(validateGrade("rejected", "18", "20")).toContain("only");
  });

  it("labels legacy NULL as not reviewed yet", () => {
    expect(reviewStatusLabel(null)).toBe("Not reviewed yet");
    expect(reviewStatusLabel("pending")).toBe("Pending review");
    expect(reviewStatusLabel("needs_correction")).toBe("Needs correction");
  });
});
