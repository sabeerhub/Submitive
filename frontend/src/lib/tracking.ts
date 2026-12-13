/**
 * Tracking status page state. Reference + identity never go in the URL:
 * the result travels via router state and sessionStorage (refresh-safe,
 * cleared when the tab closes or the student checks another submission).
 */

export interface Tracking {
  reference_number: string;
  form_title: string;
  course_code?: string | null;
  course_title?: string | null;
  workspace_name: string | null;
  submitted_at: string;
  deadline: string;
  status: string;
  review_status: "pending" | "reviewed" | "needs_correction" | "rejected" | null;
  feedback: string | null;
  reviewed_at: string | null;
  score: number | null;
  max_score: number | null;
}

export interface TrackingSession {
  tracking: Tracking;
  identity: string;
}

const KEY = "submitiv:tracking-status";

export function saveTrackingSession(session: TrackingSession): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Private mode etc. — router state still carries it for this visit.
  }
}

export function loadTrackingSession(): TrackingSession | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrackingSession;
    if (!parsed?.tracking?.reference_number || typeof parsed.identity !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearTrackingSession(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export interface TimelineStep {
  label: string;
  detail: string;
  state: "done" | "current" | "todo" | "alert";
}

/** Honest timeline from real states only — no invented progress. */
export function trackingTimeline(t: Tracking): TimelineStep[] {
  const submitted: TimelineStep = {
    label: "Submitted",
    detail: new Date(t.submitted_at).toLocaleString(),
    state: "done",
  };
  const deadline: TimelineStep = {
    label: "Deadline",
    detail: new Date(t.deadline).toLocaleString(),
    state: new Date(t.deadline).getTime() <= Date.now() ? "done" : "todo",
  };
  let decision: TimelineStep;
  switch (t.review_status) {
    case "reviewed":
      decision = { label: "Reviewed", detail: t.reviewed_at ? new Date(t.reviewed_at).toLocaleString() : "Decision recorded", state: "done" };
      break;
    case "needs_correction":
      decision = { label: "Correction needed", detail: "Read your lecturer's comment and follow their instruction.", state: "alert" };
      break;
    case "rejected":
      decision = { label: "Not accepted", detail: "Your lecturer's reason is below.", state: "alert" };
      break;
    case "pending":
      decision = { label: "Waiting for review", detail: "Your lecturer has your submission.", state: "current" };
      break;
    default:
      decision = { label: "On record", detail: "Check back here for updates.", state: "current" };
  }
  return [submitted, deadline, decision];
}
