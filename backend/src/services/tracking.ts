import { randomInt } from "node:crypto";

/**
 * Tracking + reference rules (Sabeer's follow-up idea, 2026-12-12).
 *
 * Reference format decided by Kavi: SUB-XXXX-XXXX, 8 crypto-random
 * characters from an unambiguous alphabet — no 0/O, 1/I/L confusion when a
 * student reads it off a screenshot or writes it on paper. 31^8 ≈ 8.5e11
 * combinations, and tracking also requires the identity used at submission,
 * so the reference alone is never a key to anyone's mark.
 * Legacy STV-YYYY-NNNNNNN references keep working in tracking lookup.
 */

export const REFERENCE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const NEW_REFERENCE_RE = /^SUB-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
export const LEGACY_REFERENCE_RE = /^STV-\d{4}-\d{7}$/;

export function generateReferenceNumber(): string {
  let chars = "";
  for (let i = 0; i < 8; i++) {
    chars += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  }
  return `SUB-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/**
 * Forgiving input, strict storage: uppercase, trim, drop spaces, and accept
 * a new reference typed without its dashes (SUB7K4P9X2M / 7K4P9X2M is NOT
 * accepted without the SUB prefix — that would collide with reg numbers).
 * Returns null for anything that is neither new nor legacy format.
 */
export function normalizeReference(input: string): string | null {
  const cleaned = input.trim().toUpperCase().replace(/[\s_]+/g, "");
  if (NEW_REFERENCE_RE.test(cleaned) || LEGACY_REFERENCE_RE.test(cleaned)) return cleaned;
  const compact = cleaned.replace(/-/g, "");
  const m = compact.match(/^SUB([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8})$/);
  if (m) return `SUB-${m[1].slice(0, 4)}-${m[1].slice(4)}`;
  return null;
}

export type IdentityMode = "email" | "registration" | "email_or_registration";
export const IDENTITY_MODES: IdentityMode[] = ["email", "registration", "email_or_registration"];

/** Email comparison is case-insensitive; reg numbers ignore case, spaces, dashes and slashes. */
export function normalizeEmail(value: string | null | undefined): string | null {
  const v = value?.trim().toLowerCase();
  return v ? v : null;
}

export function normalizeRegistrationNumber(value: string | null | undefined): string | null {
  const v = value?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return v ? v : null;
}

/**
 * Does the identity the student typed match what is stored, under the
 * lecturer's chosen identity mode? The typed value is tried as an email
 * and/or a registration number according to the mode — never both when the
 * lecturer chose only one.
 */
export function identityMatches(
  mode: IdentityMode,
  typed: string,
  stored: { email: string | null; registrationNumber: string | null }
): boolean {
  if (mode === "email" || mode === "email_or_registration") {
    const typedEmail = normalizeEmail(typed);
    if (typedEmail && stored.email && typedEmail === normalizeEmail(stored.email)) return true;
  }
  if (mode === "registration" || mode === "email_or_registration") {
    const typedReg = normalizeRegistrationNumber(typed);
    if (typedReg && stored.registrationNumber && typedReg === normalizeRegistrationNumber(stored.registrationNumber)) {
      return true;
    }
  }
  return false;
}

export interface TrackingSubmissionRow {
  reference_number: string;
  status: string;
  submitted_at: string;
  completed_at: string | null;
  review_status: string | null;
  review_feedback: string | null;
  reviewed_at: string | null;
  score: number | string | null;
  max_score: number | string | null;
  form_title: string;
  course_code?: string | null;
  course_title?: string | null;
  closes_at: string;
  workspace_name: string | null;
}

/**
 * The exact shape a student may see. No internal ids, no IP, no files, no
 * other students. The mark appears ONLY once the lecturer has marked the
 * submission reviewed — a score stored beside any other state (which the
 * review rules already prevent) is still never shown early.
 */
export function buildTrackingView(row: TrackingSubmissionRow) {
  const reviewed = row.review_status === "reviewed";
  const score = row.score === null ? null : Number(row.score);
  const maxScore = row.max_score === null ? null : Number(row.max_score);
  return {
    reference_number: row.reference_number,
    form_title: row.form_title,
    course_code: row.course_code ?? null,
    course_title: row.course_title ?? null,
    workspace_name: row.workspace_name,
    submitted_at: row.completed_at ?? row.submitted_at,
    deadline: row.closes_at,
    status: row.status,
    review_status: row.review_status,
    feedback: row.review_status && row.review_status !== "pending" ? row.review_feedback : null,
    reviewed_at: row.reviewed_at,
    score: reviewed ? score : null,
    max_score: reviewed ? maxScore : null,
  };
}
