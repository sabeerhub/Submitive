import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.RESEND_FROM_EMAIL ?? "noreply@submitiv.app";

/** Outside-service calls must not hang a request or a dispatcher run. */
const SEND_TIMEOUT_MS = 10_000;

/** Cartoon clock (red ring, ink hands, happy face). Inline SVG; wordmark beside it is the fallback. */
const CLOCK_SVG = `<svg width="44" height="44" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Submitiv clock"><circle cx="32" cy="32" r="26" fill="#FFFFFF" stroke="#DC2626" stroke-width="5"/><circle cx="32" cy="10" r="3" fill="#DC2626"/><line x1="32" y1="32" x2="32" y2="19" stroke="#1A0508" stroke-width="4" stroke-linecap="round"/><line x1="32" y1="32" x2="41" y2="37" stroke="#1A0508" stroke-width="4" stroke-linecap="round"/><circle cx="25" cy="27" r="2.2" fill="#1A0508"/><circle cx="39" cy="27" r="2.2" fill="#1A0508"/><path d="M25 42 Q32 47 39 42" fill="none" stroke="#1A0508" stroke-width="3" stroke-linecap="round"/></svg>`;

export function emailWrapper(bodyHtml: string) {
  return `
  <div style="font-family:-apple-system,Inter,Arial,sans-serif;background:#F2F2F7;padding:32px 16px">
    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:18px;padding:32px;border:1px solid #EDE9EA">
      <table cellpadding="0" cellspacing="0" role="presentation"><tr>
        <td style="vertical-align:middle;padding-right:12px">${CLOCK_SVG}</td>
        <td style="vertical-align:middle"><span style="font-weight:700;font-size:22px;letter-spacing:-0.5px;color:#1A0508">Submitiv<span style="color:#DC2626">.</span></span></td>
      </tr></table>
      <div style="height:1px;background:#F3E8EA;margin:22px 0"></div>
      ${bodyHtml}
      <div style="height:1px;background:#F3E8EA;margin:28px 0 16px"></div>
      <p style="color:#8A7A7E;font-size:12px;line-height:1.6;margin:0">Submitted on time. With proof.<br>Sent by Submitiv. Please do not reply with your password. We will never ask for it.</p>
    </div>
  </div>`;
}
const wrapper = emailWrapper;
const H = (t:string)=>`<h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 10px">${t}</h2>`;
const P = (t:string)=>`<p style="color:#4A3A3E;font-size:15px;line-height:1.65;margin:0 0 8px">${t}</p>`;
const BOX = (label:string,value:string)=>`<div style="background:#FFF5F5;border:1px solid #F6DEDE;border-radius:12px;padding:14px 16px;margin-top:16px"><p style="margin:0;font-size:12px;color:#8A7A7E">${label}</p><p style="margin:3px 0 0;font-size:16px;font-weight:600;color:#1A0508">${value}</p></div>`;
const BTN = (href:string,label:string)=>`<p style="margin:20px 0 4px"><a href="${href}" style="display:inline-block;background:#DC2626;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:15px;padding:13px 22px;border-radius:10px">${label}</a></p>`;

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
      <h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 12px">Submission received</h2>
      <p style="color:#4A3A3E;font-size:15px;line-height:1.65">
        Your submission for <strong>${escapeHtml(params.formTitle)}</strong> is in. We saved the exact time. Keep your reference number safe.
      </p>
      <div style="background:#FFF5F5;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#8A7A7E">Reference number</p>
        <p style="margin:2px 0 0;font-family:monospace;font-size:14px;color:#1A0508">${escapeHtml(params.referenceNumber)}</p>
      </div>
      <p style="color:#8A7A7E;font-size:12px;margin-top:14px">Submitted ${new Date(params.submittedAt).toLocaleString()}</p>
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
      <h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 12px">New submission received</h2>
      <p style="color:#4A3A3E;font-size:15px;line-height:1.65">
        <strong>${escapeHtml(params.formTitle)}</strong> has a new submission (${escapeHtml(params.referenceNumber)}).
      </p>
      <a href="${escapeHtml(params.dashboardUrl)}" style="display:inline-block;margin-top:16px;background:#DC2626;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:14px;font-weight:600">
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
      <h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 12px">Closing soon</h2>
      <p style="color:#4A3A3E;font-size:15px;line-height:1.65">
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
      <div style="background:#FFF5F5;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#8A7A7E">Feedback</p>
        <p style="margin:4px 0 0;font-size:14px;color:#1A0508;line-height:1.6">${escapeHtml(params.feedback).replace(/\n/g, "<br>")}</p>
      </div>`
    : "";
  const scoreHtml =
    params.outcome === "reviewed" && params.score != null && params.maxScore != null
      ? `
      <div style="background:#FFF5F5;border-radius:10px;padding:14px 16px;margin-top:16px">
        <p style="margin:0;font-size:12px;color:#B91C1C">Your mark</p>
        <p style="margin:4px 0 0;font-size:20px;font-weight:700;color:#1A0508">${params.score} / ${params.maxScore}</p>
      </div>`
      : "";
  return sendEmail({
    to: params.to,
    subject: `${copy.heading}: ${params.formTitle}`,
    idempotencyKey: params.idempotencyKey,
    html: wrapper(`
      <h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 12px">${copy.heading}</h2>
      <p style="color:#4A3A3E;font-size:15px;line-height:1.65">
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
      <h2 style="font-size:22px;font-weight:600;letter-spacing:-0.3px;color:#1A0508;margin:0 0 12px">Workspace invitation</h2>
      <p style="color:#4A3A3E;font-size:15px;line-height:1.65">
        ${escapeHtml(params.inviterName)} invited you to join <strong>${escapeHtml(params.workspaceName)}</strong>
        as <strong>${escapeHtml(params.role)}</strong>. This link works for 7 days.
      </p>
      <p style="margin:20px 0"><a href="${escapeHtml(params.inviteUrl)}" style="background:#DC2626;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px;display:inline-block">View invitation</a></p>
      <p style="color:#8A7A7E;font-size:12px">If you did not expect this, you can ignore this email.</p>
    `),
  });
  return true;
}

/** Owner alert when something needs attention. Plain words, no secrets. */
export async function sendMonitorAlert(params:{to:string;title:string;detail:string;url:string}):Promise<boolean>{
  if(!process.env.RESEND_API_KEY) return false;
  await sendEmail({to:params.to,subject:`Submitiv needs attention: ${params.title}`,
    html:wrapper(`${H("Something needs attention")}${P(escapeHtml(params.detail))}${BTN(escapeHtml(params.url),"Open Submitiv")}`)});
  return true;
}
