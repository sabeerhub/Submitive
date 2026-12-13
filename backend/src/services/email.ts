import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.RESEND_FROM_EMAIL ?? "noreply@submitiv.app";

/** Outside-service calls must not hang a request or a dispatcher run. */
const SEND_TIMEOUT_MS = 10_000;

/**
 * Submitiv email design — receipt standard, like a Stripe receipt.
 * 472px narrow column. Helvetica. One red accent. Precise label/value
 * table rows between hairlines. Plain sentence. One button at most.
 * No serif, no decoration. Table layout + inline styles for mail clients.
 */
const INK = "#1A0508";
const RED = "#DC2626";
const BODY = "#4A3A3E";
const MUTED = "#8A7A7E";
const HAIRLINE = "#EDE6E7";
const SANS = "'Helvetica Neue',Helvetica,Arial,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";

export function emailWrapper(bodyHtml: string, preheader = "") {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#FFFFFF">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF">
<tr><td align="center" style="padding:40px 20px">
<table role="presentation" width="472" cellpadding="0" cellspacing="0" style="width:100%;max-width:472px">
<tr><td style="font-family:${SANS};font-size:15px;font-weight:700;letter-spacing:-0.2px;color:${INK}">Submitiv<span style="color:${RED}">.</span></td></tr>
<tr><td style="padding-top:36px">${bodyHtml}</td></tr>
<tr><td style="padding-top:40px;border-bottom:1px solid ${HAIRLINE};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding-top:16px;font-family:${SANS};font-size:12px;line-height:1.6;color:${MUTED}">Submitiv will never ask for your password.</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}
const wrapper = emailWrapper;

const title = (t: string) =>
  `<h1 style="margin:0 0 12px;font-family:${SANS};font-size:24px;font-weight:600;line-height:1.25;letter-spacing:-0.3px;color:${INK}">${t}</h1>`;
const para = (t: string) =>
  `<p style="margin:0;font-family:${SANS};font-size:15px;line-height:1.55;color:${BODY}">${t}</p>`;
const small = (t: string) =>
  `<p style="margin:20px 0 0;font-family:${SANS};font-size:13px;line-height:1.6;color:${MUTED}">${t}</p>`;
/** Precise receipt rows: label left, value right, hairline between. */
const rows = (items: Array<[string, string, boolean?]>) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px;border-top:1px solid ${HAIRLINE}">` +
  items.map(([label, value, mono]) =>
    `<tr><td style="padding:12px 16px 12px 0;border-bottom:1px solid ${HAIRLINE};font-family:${SANS};font-size:14px;line-height:1.45;color:${MUTED};vertical-align:top">${label}</td>` +
    `<td align="right" style="padding:12px 0;border-bottom:1px solid ${HAIRLINE};font-family:${mono ? "'SF Mono',Consolas,monospace" : SANS};font-size:14px;font-weight:500;line-height:1.45;color:${INK};vertical-align:top">${value}</td></tr>`
  ).join("") +
  `</table>`;
const button = (href: string, label: string) =>
  `<p style="margin:28px 0 0"><a href="${href}" style="display:inline-block;background:${RED};color:#FFFFFF;text-decoration:none;font-family:${SANS};font-size:15px;font-weight:500;line-height:1;padding:13px 20px;border-radius:6px">${label}</a></p>`;
const strong = (t: string) => `<span style="color:${INK};font-weight:500">${t}</span>`;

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

export function submissionConfirmationHtml(params: {
  formTitle: string;
  referenceNumber: string;
  submittedAt: string;
}) {
  return wrapper(
    title("Submission received") +
      para("Your submission is in. We saved the exact time.") +
      rows([
        ["Submission", escapeHtml(params.formTitle)],
        ["Reference", escapeHtml(params.referenceNumber), true],
        ["Submitted", escapeHtml(new Date(params.submittedAt).toLocaleString())],
      ]) +
      small("Keep your reference safe. You will need it to check your result."),
    `Your submission for ${params.formTitle} is in.`
  );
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
    html: submissionConfirmationHtml(params),
  });
}

export function ownerNewSubmissionHtml(params: {
  formTitle: string;
  referenceNumber: string;
  dashboardUrl: string;
}) {
  return wrapper(
    title("New submission") +
      para("A new submission just came in.") +
      rows([
        ["Submission", escapeHtml(params.formTitle)],
        ["Reference", escapeHtml(params.referenceNumber), true],
      ]) +
      button(escapeHtml(params.dashboardUrl), "View submission"),
    `New submission for ${params.formTitle}.`
  );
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
    html: ownerNewSubmissionHtml(params),
  });
}

export function deadlineReminderHtml(params: { formTitle: string; closesAt: string }) {
  return wrapper(
    title("Closing soon") +
      para("This submission link is about to close.") +
      rows([
        ["Submission", escapeHtml(params.formTitle)],
        ["Closes", escapeHtml(new Date(params.closesAt).toLocaleString())],
      ]) +
      small("After the deadline, the link stops accepting submissions."),
    `${params.formTitle} is closing soon.`
  );
}

export async function sendDeadlineReminder(params: { to: string; formTitle: string; closesAt: string }) {
  if (!process.env.RESEND_API_KEY) return;
  await sendEmail({
    to: params.to,
    subject: `Closing soon: ${params.formTitle}`,
    html: deadlineReminderHtml(params),
  });
}

const REVIEW_OUTCOME_COPY: Record<string, { heading: string; line: string }> = {
  reviewed: {
    heading: "Submission reviewed",
    line: "Your submission has been reviewed.",
  },
  needs_correction: {
    heading: "Correction needed",
    line: "Your submission needs a correction. The feedback is below.",
  },
  rejected: {
    heading: "Submission not accepted",
    line: "Your submission was not accepted. The reason is below.",
  },
};

export function reviewOutcomeHtml(params: {
  formTitle: string;
  referenceNumber: string;
  outcome: string;
  feedback: string | null;
  score?: number | null;
  maxScore?: number | null;
}) {
  const copy = REVIEW_OUTCOME_COPY[params.outcome] ?? REVIEW_OUTCOME_COPY.reviewed;
  const table: Array<[string, string, boolean?]> = [
    ["Submission", escapeHtml(params.formTitle)],
    ["Reference", escapeHtml(params.referenceNumber), true],
  ];
  if (params.outcome === "reviewed" && params.score != null && params.maxScore != null) {
    table.push(["Your mark", `${params.score} / ${params.maxScore}`]);
  }
  const feedback = params.feedback
    ? `<p style="margin:28px 0 6px;font-family:${SANS};font-size:13px;color:${MUTED}">Feedback</p>` +
      `<p style="margin:0;font-family:${SANS};font-size:15px;line-height:1.55;color:${INK}">${escapeHtml(params.feedback).replace(/\n/g, "<br>")}</p>`
    : "";
  return wrapper(
    title(copy.heading) +
      para(copy.line) +
      rows(table) +
      feedback,
    `${copy.heading}: ${params.formTitle}`
  );
}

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
  return sendEmail({
    to: params.to,
    subject: `${copy.heading}: ${params.formTitle}`,
    idempotencyKey: params.idempotencyKey,
    html: reviewOutcomeHtml(params),
  });
}

function escapeHtml(input: string) {
  return input.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

export function workspaceInviteHtml(params: {
  workspaceName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
}) {
  return wrapper(
    title("You are invited") +
      para(`${strong(escapeHtml(params.inviterName))} invited you to join a workspace on Submitiv.`) +
      rows([
        ["Workspace", escapeHtml(params.workspaceName)],
        ["Your role", escapeHtml(params.role)],
      ]) +
      button(escapeHtml(params.inviteUrl), "View invitation") +
      small("This link works for 7 days. If you did not expect this, you can ignore this email."),
    `Invitation to join ${params.workspaceName} on Submitiv.`
  );
}

/** Workspace invite email. Returns false when email is not configured (link still works). */
export async function sendWorkspaceInvite(params: {
  to: string; workspaceName: string; inviterName: string; role: string; inviteUrl: string;
}): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  await sendEmail({
    to: params.to,
    subject: `You are invited to ${params.workspaceName} on Submitiv`,
    html: workspaceInviteHtml(params),
  });
  return true;
}

export function monitorAlertHtml(params: { detail: string; url: string }) {
  return wrapper(
    title("Something needs attention") +
      para("One thing in Submitiv needs your attention.") +
      rows([["Detail", escapeHtml(params.detail)]]) +
      button(escapeHtml(params.url), "Open Submitiv"),
    "Something in Submitiv needs attention."
  );
}

/** Owner alert when something needs attention. Plain words, no secrets. */
export async function sendMonitorAlert(params:{to:string;title:string;detail:string;url:string}):Promise<boolean>{
  if(!process.env.RESEND_API_KEY) return false;
  await sendEmail({to:params.to,subject:`Submitiv needs attention: ${params.title}`,
    html:monitorAlertHtml(params)});
  return true;
}

/**
 * Forgot-password email, in the same locked design. Wired: the backend
 * generates the reset link with the Firebase Admin SDK and sends it
 * through Resend (services/passwordReset.ts), so Firebase's own plain
 * template is never used. The reset URL is a secret — it appears only
 * in this email, never in logs or API responses.
 */
export function passwordResetHtml(params: { resetUrl: string }) {
  return wrapper(
    title("Reset your password") +
      para("Use the button below to choose a new password.") +
      button(escapeHtml(params.resetUrl), "Reset password") +
      small("This link expires soon and works once. If you did not ask for this, ignore this email. Your password stays the same."),
    "Reset your Submitiv password."
  );
}

/** Sends the reset email. Throws on failure (including missing API key);
 *  the password-reset service swallows it to stay anti-enumeration. */
export async function sendPasswordReset(params: { to: string; resetUrl: string }) {
  await sendEmail({
    to: params.to,
    subject: "Reset your Submitiv password",
    html: passwordResetHtml(params),
  });
}
