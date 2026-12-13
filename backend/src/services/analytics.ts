/**
 * Pure analytics aggregation for the workspace dashboard.
 *
 * Every number here is counted from real submission rows passed in by the
 * route — nothing is seeded, estimated, or smoothed. A day with no
 * submissions is an honest zero.
 */

export interface AnalyticsSubmissionRow {
  submitted_at: string;
  form_id: string;
  status: string;
  review_status: string | null;
}

export interface ReviewBreakdown {
  pending: number;
  reviewed: number;
  needs_correction: number;
  rejected: number;
  legacy: number;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Calendar date (YYYY-MM-DD) of an instant in the given IANA timezone. */
export function dateKeyInTimeZone(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

function shiftDateKey(key: string, deltaDays: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return date.toISOString().slice(0, 10);
}

/** The `days` calendar date keys ending today in `timeZone`, oldest first. */
export function periodDateKeys(days: number, timeZone: string, now: Date): string[] {
  const todayKey = dateKeyInTimeZone(now, timeZone);
  return Array.from({ length: days }, (_, i) => shiftDateKey(todayKey, i - (days - 1)));
}

export interface DailyAnalytics {
  daily: { date: string; count: number }[];
  total_submissions: number;
  previous_period_total: number;
  /** Rows that fall inside the current period (for breakdowns / top forms). */
  currentRows: AnalyticsSubmissionRow[];
}

/**
 * Bucket rows into the current `days`-day window (in `timeZone`) and count
 * the immediately preceding window of the same length for the delta.
 */
export function bucketDaily(
  rows: AnalyticsSubmissionRow[],
  days: number,
  timeZone: string,
  now: Date
): DailyAnalytics {
  const keys = periodDateKeys(days, timeZone, now);
  const counts = new Map<string, number>(keys.map((k) => [k, 0]));
  const previousKeys = new Set(
    Array.from({ length: days }, (_, i) => shiftDateKey(keys[0], i - days))
  );

  let previousPeriodTotal = 0;
  const currentRows: AnalyticsSubmissionRow[] = [];

  for (const row of rows) {
    const submitted = new Date(row.submitted_at);
    if (Number.isNaN(submitted.getTime())) continue;
    const key = dateKeyInTimeZone(submitted, timeZone);
    if (counts.has(key)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      currentRows.push(row);
    } else if (previousKeys.has(key)) {
      previousPeriodTotal += 1;
    }
  }

  const daily = keys.map((date) => ({ date, count: counts.get(date) ?? 0 }));
  return {
    daily,
    total_submissions: currentRows.length,
    previous_period_total: previousPeriodTotal,
    currentRows,
  };
}

/**
 * Review-state counts for completed submissions only. Legacy rows predate
 * the review workflow (review_status IS NULL) and are counted separately —
 * never silently folded into "pending".
 */
export function reviewBreakdown(rows: AnalyticsSubmissionRow[]): ReviewBreakdown {
  const breakdown: ReviewBreakdown = {
    pending: 0,
    reviewed: 0,
    needs_correction: 0,
    rejected: 0,
    legacy: 0,
  };
  for (const row of rows) {
    if (row.status !== "completed") continue;
    switch (row.review_status) {
      case "pending":
        breakdown.pending += 1;
        break;
      case "reviewed":
        breakdown.reviewed += 1;
        break;
      case "needs_correction":
        breakdown.needs_correction += 1;
        break;
      case "rejected":
        breakdown.rejected += 1;
        break;
      default:
        breakdown.legacy += 1;
        break;
    }
  }
  return breakdown;
}

/** Top forms by submission count in the period, titles resolved by caller. */
export function topForms(
  rows: AnalyticsSubmissionRow[],
  titlesById: Map<string, string>,
  limit = 5
): { form_id: string; title: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.form_id, (counts.get(row.form_id) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([form_id, count]) => ({
      form_id,
      title: titlesById.get(form_id) ?? "Untitled request",
      count,
    }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, limit);
}

export interface DashboardSubmissionRow {
  id: string;
  form_id: string;
  reference_number: string;
  submitter_name: string | null;
  submitter_email: string | null;
  submitter_registration_number: string | null;
  status: string;
  review_status: string | null;
  submitted_at: string;
}

/** Shape one submission row for the lecturer dashboard lists. */
export function dashboardSubmission(row: DashboardSubmissionRow, titlesById: Map<string, string>) {
  return {
    id: row.id,
    form_id: row.form_id,
    form_title: titlesById.get(row.form_id) ?? "Untitled request",
    reference_number: row.reference_number,
    submitter_name: row.submitter_name,
    submitter_email: row.submitter_email,
    submitter_registration_number: row.submitter_registration_number,
    status: row.status,
    review_status: row.review_status,
    submitted_at: row.submitted_at,
  };
}
