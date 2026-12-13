import { AppError } from "../middleware/errorHandler.js";

export type FormWindow = {
  opens_at: string | null;
  closes_at: string | null;
  allow_late?: boolean | null;
  category?: string | null;
  status: "draft" | "live" | "closed" | "archived";
};

export type DeadlineState = {
  isOpen: boolean;
  reason?: "not_yet_open" | "deadline_passed" | "draft" | "archived" | "closed";
  msRemaining: number | null;
};

/**
 * Single source of truth for whether a form currently accepts submissions.
 * This function is called from THREE layers, per the PRD's "impossible to
 * bypass" requirement:
 *   1. Frontend (via GET /api/forms/:slug) — to render countdown / locked UI.
 *   2. This same function, again, inside POST /api/submissions — never trust
 *      the client's belief that the form was open.
 *   3. A Postgres check (see database/schema.sql `chk_deadline_after_open`
 *      and the `locked` column maintained by a scheduled job) as the final
 *      belt-and-suspenders layer if application logic is ever bypassed.
 *
 * Server clock (not client clock) is authoritative throughout.
 */
export function getDeadlineState(form: FormWindow, now: Date = new Date()): DeadlineState {
  if (form.status === "archived") {
    return { isOpen: false, reason: "archived", msRemaining: null };
  }
  if (form.status === "draft") {
    return { isOpen: false, reason: "draft", msRemaining: null };
  }
  // An owner-closed form stays closed even if closes_at is still in the
  // future — status is a manual override, not just a derived field. Without
  // this check, manually closing a form did nothing until its deadline
  // actually passed.
  if (form.status === "closed") {
    return { isOpen: false, reason: "closed", msRemaining: null };
  }

  const closesAt = form.closes_at ? new Date(form.closes_at).getTime() : null;
  const opensAt = form.opens_at ? new Date(form.opens_at).getTime() : null;
  const nowMs = now.getTime();

  if (opensAt && nowMs < opensAt) {
    return { isOpen: false, reason: "not_yet_open", msRemaining: opensAt - nowMs };
  }

  if (closesAt !== null && nowMs >= closesAt) {
    // Assignment is hard timeout: link unavailable, no late mark (Sabeer).
    // Other categories may allow late only when creator turned it on.
    if (form.allow_late && form.category !== "assignment") {
      return { isOpen: true, msRemaining: 0 };
    }
    return { isOpen: false, reason: "deadline_passed", msRemaining: 0 };
  }

  return { isOpen: true, msRemaining: closesAt === null ? null : closesAt - nowMs };
}

/**
 * Guard used at the top of every submission-mutating route handler.
 * Throws a 403 AppError if the form is not currently open, so a single
 * call blocks create/edit/upload attempts after the deadline regardless
 * of what the client sent.
 */
export function assertFormIsOpen(form: FormWindow) {
  const state = getDeadlineState(form);
  if (!state.isOpen) {
    const message =
      state.reason === "not_yet_open"
        ? "This submission has not opened yet. Come back when it opens."
        : state.reason === "draft"
          ? "This submission is not published yet."
          : state.reason === "deadline_passed"
            ? "Timeout. The deadline has passed and this link is no longer available."
            : "This submission is closed, so nothing more can be sent.";
    throw new AppError(message, 403);
  }
}
