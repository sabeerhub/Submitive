/** Maps Firebase Auth error codes to plain, helpful copy. Never blames. */
export function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  // Same message for wrong password and unknown email — never reveal
  // which part was wrong, so accounts cannot be probed.
  if (code.includes("wrong-password") || code.includes("invalid-credential") || code.includes("user-not-found")) {
    return "That email or password is not correct. Check both and try again, or reset your password below.";
  }
  if (code.includes("email-already-in-use")) {
    return "An account with this email already exists. Log in instead, or reset your password if you forgot it.";
  }
  if (code.includes("weak-password")) {
    return "That password is too short. Use at least 8 characters — a short sentence works well.";
  }
  if (code.includes("invalid-email")) return "That email address does not look complete. Check it and try again.";
  if (code.includes("too-many-requests")) {
    return "Too many tries in a short time. Please wait a few minutes, then try again.";
  }
  if (code.includes("popup-closed-by-user") || code.includes("cancelled-popup-request")) {
    return "Sign-in was cancelled before it finished. Tap the button to try again.";
  }
  if (code.includes("popup-blocked")) {
    return "Your browser blocked the sign-in window. Allow pop-ups for this site, or log in with email instead.";
  }
  if (code.includes("network-request-failed")) {
    return "You seem to be offline. Check your connection, then try again.";
  }
  if (code.includes("user-disabled")) {
    return "This account has been disabled. Contact your workspace owner for help.";
  }
  if (code.includes("requires-recent-login")) {
    return "For your safety, log in again to continue.";
  }
  return "Something went wrong while signing in. Please try again.";
}
