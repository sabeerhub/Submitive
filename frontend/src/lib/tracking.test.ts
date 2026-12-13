// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearTrackingSession,
  loadTrackingSession,
  saveTrackingSession,
  trackingTimeline,
  type Tracking,
} from "./tracking.js";

const tracking: Tracking = {
  reference_number: "SUB-7K4P-9X2M",
  form_title: "Assignment 2",
  course_code: "CSC 308",
  course_title: "Operating Systems",
  workspace_name: "FUD",
  submitted_at: "2026-12-17T10:00:00.000Z",
  deadline: "2026-12-18T22:59:00.000Z",
  status: "completed",
  review_status: "reviewed",
  feedback: "Good work.",
  reviewed_at: "2026-12-20T10:00:00.000Z",
  score: 18,
  max_score: 20,
};

describe("tracking status session (never in the URL)", () => {
  beforeEach(() => sessionStorage.clear());

  it("round-trips through sessionStorage for refresh safety", () => {
    saveTrackingSession({ tracking, identity: "FUD/IT/22/001" });
    expect(loadTrackingSession()?.tracking.reference_number).toBe("SUB-7K4P-9X2M");
    expect(loadTrackingSession()?.identity).toBe("FUD/IT/22/001");
  });

  it("returns null with no session or corrupt data, so the page guards back to /track", () => {
    expect(loadTrackingSession()).toBeNull();
    sessionStorage.setItem("submitiv:tracking-status", "{broken");
    expect(loadTrackingSession()).toBeNull();
    sessionStorage.setItem("submitiv:tracking-status", JSON.stringify({ nope: true }));
    expect(loadTrackingSession()).toBeNull();
  });

  it("clears for check-another", () => {
    saveTrackingSession({ tracking, identity: "a@b.com" });
    clearTrackingSession();
    expect(loadTrackingSession()).toBeNull();
  });
});

describe("tracking timeline", () => {
  it("shows reviewed as done with the decision time", () => {
    const steps = trackingTimeline(tracking);
    expect(steps.map((s) => s.label)).toEqual(["Submitted", "Deadline", "Reviewed"]);
    expect(steps[2].state).toBe("done");
  });

  it("flags correction and rejection honestly, pending as current", () => {
    expect(trackingTimeline({ ...tracking, review_status: "needs_correction" })[2].state).toBe("alert");
    expect(trackingTimeline({ ...tracking, review_status: "rejected" })[2].label).toBe("Not accepted");
    expect(trackingTimeline({ ...tracking, review_status: "pending" })[2].state).toBe("current");
    expect(trackingTimeline({ ...tracking, review_status: null })[2].label).toBe("On record");
  });
});
