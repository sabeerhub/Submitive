export interface DashboardSubmission {
  id: string;
  form_id: string;
  form_title: string;
  reference_number: string;
  submitter_name: string | null;
  submitter_email: string | null;
  submitter_registration_number: string | null;
  status: string;
  review_status: string | null;
  submitted_at: string;
}

export interface Analytics {
  pending_review: { count: number; items: DashboardSubmission[] };
  recent_submissions: DashboardSubmission[];
  /** null when Quizy tables are not available yet — never a fake zero. */
  live_quizzes: number | null;
  daily: { date: string; count: number }[];
  total_submissions: number;
  previous_period_total: number;
  review_status: {
    pending: number;
    reviewed: number;
    needs_correction: number;
    rejected: number;
    legacy: number;
  };
  top_forms: { form_id: string; title: string; count: number }[];
  total_forms: number;
  live_forms: number;
  days: number;
  timezone: string;
}

/**
 * Older backends return a smaller analytics shape (no review_status,
 * top_forms, previous_period_total, or timezone). Fill safe defaults so
 * the dashboard renders honest zeros instead of crashing to a blank page.
 */
export function normalizeAnalytics(raw: Partial<Analytics> | null | undefined, days: number): Analytics {
  const review = raw?.review_status;
  return {
    pending_review: {
      count: raw?.pending_review?.count ?? 0,
      items: Array.isArray(raw?.pending_review?.items) ? raw.pending_review.items : [],
    },
    recent_submissions: Array.isArray(raw?.recent_submissions) ? raw.recent_submissions : [],
    live_quizzes: typeof raw?.live_quizzes === "number" ? raw.live_quizzes : null,
    daily: Array.isArray(raw?.daily) ? raw.daily : [],
    total_submissions: raw?.total_submissions ?? 0,
    previous_period_total: raw?.previous_period_total ?? 0,
    review_status: {
      pending: review?.pending ?? 0,
      reviewed: review?.reviewed ?? 0,
      needs_correction: review?.needs_correction ?? 0,
      rejected: review?.rejected ?? 0,
      legacy: review?.legacy ?? 0,
    },
    top_forms: Array.isArray(raw?.top_forms) ? raw.top_forms : [],
    total_forms: raw?.total_forms ?? 0,
    live_forms: raw?.live_forms ?? 0,
    days: raw?.days ?? days,
    timezone: raw?.timezone ?? "UTC",
  };
}
