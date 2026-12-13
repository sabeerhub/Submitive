import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.RESEND_FROM_EMAIL ?? "noreply@submitiv.app";

/** Outside-service calls must not hang a request or a dispatcher run. */
const SEND_TIMEOUT_MS = 10_000;

function wrapper(bodyHtml: string) {
  return `
  <div style="font-family:Inter,Arial,sans-serif;background:#F8FAFC;padding:32px">
    <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;border:1px solid #E2E8F0">
      <p style="font-weight:700;font-size:16px;color:#0F172A;margin:0 0 20px">Submitiv</p>
      ${bodyHtml}
      <p style="color:#94A3B8;font-size:12px;margin-top:28px">Sent by Submitiv — Create. Share. Collect. Close.</p>
    </div>
  </div>`;
}

/**
 * Single send path for every email. Checks Resend's error object (the SDK
 * resolves with { data, error } instead of throwing — ignoring it would
 * report failed sends as successes) and bounds the wait with a timeout.
 * The timeout cannot cancel the SDK's underlying request; for review
 * emails the stable idempotency key makes a later retry safe anyway.
 * Returns the provider message id.
 */
async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
}): Promise<string> {
  if (!process.env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is not configured");
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Resend send timed out after ${SEND_TIMEOUT_MS}ms`)),
      SEND_TIMEOUT_MS
    );
  });
  try {
    const result = await Promise.race([
      resend.emails.send(
        { from: FROM, to: params.to, subject: params.subject, html: params.html },
        params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
      ),
      timeout,
    ]);
    if (result.error) {
      throw new Error(`Resend send failed: ${result.error.message}`);
    }
    return result.data.id;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function sendSubmissionConfirmation(params: {
  to: string;
  formTitle: string;
  referenceNumber: string;
  submittedAt: string;
}) {
  if (!process.env.RESEND_API_KEY) return; // no-op in environments without email configured
  await sendEmail({
    to: params.to,
    subject: `Received: ${params.formTitle}`,
    html: wrapper(`
      <h2 style="font-size:18px;color:#0F172A;margin:0 0 12px">Submission received</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6">
        Your submission for <strong>${escapeHtml(params.formTitle)}</strong> has been received and timestamped.
      </p>
      <div style="background:#F8FAFC;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#94A3B8">Reference number</p>
        <p style="margin:2px 0 0;font-family:monospace;font-size:14px;color:#0F172A">${escapeHtml(params.referenceNumber)}</p>
      </div>
      <p style="color:#94A3B8;font-size:12px;margin-top:14px">Submitted ${new Date(params.submittedAt).toLocaleString()}</p>
    `),
  });
}

export async function sendOwnerNewSubmissionNotice(params: {
  to: string;
  formTitle: string;
  referenceNumber: string;
  dashboardUrl: string;
}) {
  if (!process.env.RESEND_API_KEY) return;
  await sendEmail({
    to: params.to,
    subject: `New submission: ${params.formTitle}`,
    html: wrapper(`
      <h2 style="font-size:18px;color:#0F172A;margin:0 0 12px">New submission received</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6">
        <strong>${escapeHtml(params.formTitle)}</strong> just received a new submission (${escapeHtml(params.referenceNumber)}).
      </p>
      <a href="${escapeHtml(params.dashboardUrl)}" style="display:inline-block;margin-top:16px;background:#0EA5E9;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:14px;font-weight:600">
        View in dashboard
      </a>
    `),
  });
}

export async function sendDeadlineReminder(params: { to: string; formTitle: string; closesAt: string }) {
  if (!process.env.RESEND_API_KEY) return;
  await sendEmail({
    to: params.to,
    subject: `Closing soon: ${params.formTitle}`,
    html: wrapper(`
      <h2 style="font-size:18px;color:#0F172A;margin:0 0 12px">Deadline approaching</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6">
        <strong>${escapeHtml(params.formTitle)}</strong> closes at ${new Date(params.closesAt).toLocaleString()}.
      </p>
    `),
  });
}

const REVIEW_OUTCOME_COPY: Record<string, { heading: string; line: string }> = {
  reviewed: {
    heading: "Submission reviewed",
    line: "Your submission has been reviewed.",
  },
  needs_correction: {
    heading: "Correction needed",
    line: "Your submission needs a correction. Please read the feedback below.",
  },
  rejected: {
    heading: "Submission not accepted",
    line: "Your submission was not accepted. The reason is below.",
  },
};

/**
 * Phase 3E-1 review outcome email, sent by the outbox dispatcher.
 * Unlike the fire-and-forget emails above, this one MUST throw on any
 * failure (including a missing API key) so the dispatcher can retry and
 * eventually dead-letter visibly instead of silently dropping the email.
 * The idempotency key is the notification job id — stable across retries.
 */
export async function sendReviewOutcome(params: {
  to: string;
  formTitle: string;
  referenceNumber: string;
  outcome: string;
  feedback: string | null;
  score?: number | null;
  maxScore?: number | null;
  idempotencyKey: string;
}): Promise<string> {
  const copy = REVIEW_OUTCOME_COPY[params.outcome] ?? REVIEW_OUTCOME_COPY.reviewed;
  const feedbackHtml = params.feedback
    ? `
      <div style="background:#F8FAFC;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#94A3B8">Feedback</p>
        <p style="margin:4px 0 0;font-size:14px;color:#0F172A;line-height:1.6">${escapeHtml(params.feedback).replace(/\n/g, "<br>")}</p>
      </div>`
    : "";
  const scoreHtml =
    params.outcome === "reviewed" && params.score != null && params.maxScore != null
      ? `
      <div style="background:#FFF1F2;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#9F1239">Your mark</p>
        <p style="margin:4px 0 0;font-size:20px;font-weight:700;color:#1A0508">${params.score} / ${params.maxScore}</p>
      </div>`
      : "";
  return sendEmail({
    to: params.to,
    subject: `${copy.heading}: ${params.formTitle}`,
    idempotencyKey: params.idempotencyKey,
    html: wrapper(`
      <h2 style="font-size:18px;color:#0F172A;margin:0 0 12px">${copy.heading}</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6">
        ${copy.line} This is for <strong>${escapeHtml(params.formTitle)}</strong>
        (reference <span style="font-family:monospace">${escapeHtml(params.referenceNumber)}</span>).
      </p>
      ${scoreHtml}
      ${feedbackHtml}
    `),
  });
}

function escapeHtml(input: string) {
  return input.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** Workspace invite email. Returns false when email is not configured (link still works). */
export async function sendWorkspaceInvite(params: {
  to: string; workspaceName: string; inviterName: string; role: string; inviteUrl: string;
}): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  await sendEmail({
    to: params.to,
    subject: `You are invited to ${params.workspaceName} on Submitiv`,
    html: wrapper(`
      <h2 style="font-size:18px;color:#0F172A;margin:0 0 12px">Workspace invitation</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6">
        ${escapeHtml(params.inviterName)} invited you to join <strong>${escapeHtml(params.workspaceName)}</strong>
        as <strong>${escapeHtml(params.role)}</strong>. This link expires in 7 days.
      </p>
      <p style="margin:20px 0"><a href="${escapeHtml(params.inviteUrl)}" style="background:#DC2626;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;display:inline-block">View invitation</a></p>
      <p style="color:#94A3B8;font-size:12px">If you did not expect this, you can ignore this email.</p>
    `),
  });
  return true;
}
