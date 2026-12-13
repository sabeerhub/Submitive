export interface NotificationPrefs {
  new_submission_email: boolean;
  deadline_email: boolean;
  team_invite_email: boolean;
}

export interface Owner {
  id: string;
  firebase_uid: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  notification_prefs?: NotificationPrefs;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  brand_color: string;
  description?: string | null;
  plan: "free" | "pro" | "enterprise";
  storage_used_bytes: number;
  storage_limit_bytes: number;
  /** My role in this workspace (owner full, admin publish/invite, member view+review). */
  role?: "owner" | "admin" | "member";
}

export interface WorkspaceInvite {
  id: string;
  email: string;
  role: "admin" | "member";
  status: string;
  expires_at: string;
  created_at: string;
  workspace: { id: string; name: string; slug: string } | null;
  inviter: { name: string; email: string } | null;
}

export interface FormSummary {
  id: string;
  title: string;
  course_code?: string | null;
  course_title?: string | null;
  description?: string | null;
  instructions?: string | null;
  timezone?: string;
  slug: string;
  status: "draft" | "live" | "closed" | "archived";
  category?: string;
  closes_at: string | null;
  allow_late?: boolean;
  created_at: string;
}

export type FieldType =
  | "full_name" | "email" | "phone" | "matric_number" | "employee_id"
  | "department" | "course" | "organization" | "level" | "rich_text"
  | "file_upload" | "short_text" | "long_text" | "number" | "date"
  | "checkbox" | "radio" | "dropdown" | "url" | "custom";

// The Step 2 "identity" screen of the public submission flow only ever
// collects these field types; everything else belongs to Step 3/4's
// submission workspace.
export const IDENTITY_FIELD_TYPES = new Set<FieldType>(["full_name", "email", "matric_number", "employee_id", "phone"]);

export interface FormField {
  id: string;
  field_type: FieldType;
  label: string;
  placeholder?: string | null;
  help_text?: string | null;
  description?: string | null;
  is_required: boolean;
  validation?: Record<string, unknown>;
  options?: string[];
  position: number;
}

/** Lecturer's choice: how students identify + track (reference + this). */
export type IdentityMode = "email" | "registration" | "email_or_registration";

export interface FormDetail {
  id: string;
  workspace_id: string;
  title: string;
  course_code?: string | null;
  course_title?: string | null;
  description?: string | null;
  instructions?: string | null;
  slug: string;
  status: "draft" | "live" | "closed" | "archived";
  opens_at: string | null;
  category?: string;
  closes_at: string | null;
  allow_late?: boolean;
  timezone: string;
  max_upload_size_mb: number;
  max_files: number;
  allowed_file_types: string[];
  duplicate_policy: "unlimited" | "one_per_email" | "one_per_matric" | "one_per_employee_id" | "one_per_phone" | "one_per_organization";
  identity_mode?: IdentityMode;
  confirmation_message?: string;
  form_fields: FormField[];
}

/** Phase 3E-1 review state. null = legacy submission from before reviews existed. */
export type ReviewStatus = "pending" | "reviewed" | "needs_correction" | "rejected";

export interface SubmissionSummary {
  id: string;
  reference_number: string;
  submitter_email: string | null;
  submitter_registration_number?: string | null;
  submitter_name: string | null;
  score?: number | null;
  max_score?: number | null;
  status: "submitted" | "completed" | "flagged";
  review_status: ReviewStatus | null;
  reviewed_at: string | null;
  submitted_at: string;
}

export interface ReviewCounts {
  pending: number;
  reviewed: number;
  needs_correction: number;
  rejected: number;
  legacy: number;
  all: number;
}

export interface ReviewHistoryEntry {
  id: string;
  action: string;
  actor_id: string | null;
  metadata: {
    submission_id?: string;
    previous_review_status?: ReviewStatus | null;
    new_review_status?: ReviewStatus;
    feedback?: string | null;
    score?: number | null;
    max_score?: number | null;
  } | null;
  created_at: string;
}

export interface SubmissionFile {
  id: string;
  field_id: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  download_url: string;
}

export interface SubmissionDetail {
  submission: {
    id: string;
    reference_number: string;
    submitter_email: string | null;
    submitter_registration_number?: string | null;
    score?: number | null;
    max_score?: number | null;
    status: string;
    review_status: ReviewStatus | null;
    review_feedback: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
    submitted_at: string;
    ip_address: string | null;
    form: { id: string; title: string; form_fields: { id: string; label: string; field_type: FieldType; position: number }[] };
  };
  values: { field_id: string; value_text: string | null; value_json: unknown }[];
  files: SubmissionFile[];
  review_history: ReviewHistoryEntry[];
}

export interface WorkspaceMember {
  id: string;
  role: "owner" | "admin" | "member";
  invited_at: string;
  accepted_at: string | null;
  owner: { id: string; email: string; full_name: string | null; avatar_url: string | null };
}
