import { generatePasswordResetLink } from "../config/firebase.js";
import { sendPasswordReset } from "./email.js";

/**
 * Password reset, anti-enumeration by design.
 *
 * The route answers every well-formed request with the same generic
 * message and does the real work in the background, so neither the
 * response body nor its timing reveals whether the email has an account.
 * Every failure here — no such user, Google-only account, email provider
 * down — is swallowed the same way. The reset link is a secret: it goes
 * only into the email to the account owner, never into logs or responses.
 */
export interface PasswordResetDeps {
  generateLink: (email: string) => Promise<string>;
  sendEmail: (params: { to: string; resetUrl: string }) => Promise<unknown>;
}

const defaultDeps: PasswordResetDeps = {
  generateLink: generatePasswordResetLink,
  sendEmail: sendPasswordReset,
};

/** Returns true only when a reset email was actually sent. Internal use
 *  and tests only — this result must never reach the HTTP response. */
export async function processPasswordReset(
  rawEmail: string,
  deps: PasswordResetDeps = defaultDeps
): Promise<boolean> {
  const email = rawEmail.trim().toLowerCase();
  try {
    const resetUrl = await deps.generateLink(email);
    await deps.sendEmail({ to: email, resetUrl });
    return true;
  } catch {
    // Deliberately silent and detail-free: user-not-found must look
    // exactly like every other outcome from the outside.
    return false;
  }
}

export const FORGOT_PASSWORD_MESSAGE =
  "If an account exists for that email, a reset link is on its way.";
