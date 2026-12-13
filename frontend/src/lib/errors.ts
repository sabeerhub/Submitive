/**
 * One place for error meaning + copy.
 *
 * Every failed request becomes an ApiError with a status, and every screen
 * turns it into plain words: what happened + what to do next. Copy never
 * blames the person, never shows internal details (status codes, stack
 * traces, database words), and never pretends an error is an empty list.
 */

export type ErrorKind =
  | "offline"
  | "rate_limited"
  | "unauthorized"
  | "not_found"
  | "conflict"
  | "closed"
  | "validation"
  | "server"
  | "unknown";

export class ApiError extends Error {
  status: number;
  kind: ErrorKind;
  /** Server-provided plain message, when it is safe to show. */
  serverMessage: string | null;

  constructor(status: number, serverMessage: string | null = null) {
    super(serverMessage ?? `Request failed (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.serverMessage = serverMessage;
    this.kind = kindForStatus(status);
  }
}

export function kindForStatus(status: number): ErrorKind {
  if (status === 0) return "offline";
  if (status === 401) return "unauthorized";
  if (status === 403) return "closed";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 422 || status === 400) return "validation";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "unknown";
}

export function isOfflineError(err: unknown): boolean {
  return err instanceof ApiError && err.kind === "offline";
}

export function errorKind(err: unknown): ErrorKind {
  if (err instanceof ApiError) return err.kind;
  // fetch() throws TypeError when the network itself fails (offline, DNS).
  if (err instanceof TypeError) return "offline";
  return "unknown";
}

const KIND_COPY: Record<ErrorKind, string> = {
  offline: "You seem to be offline. Check your connection, then try again. Nothing you entered is lost.",
  rate_limited: "Too many tries in a short time. Please wait about a minute, then try again.",
  unauthorized: "Your session has expired. Log in again to continue where you left off.",
  not_found: "We could not find that. Check the link and try again.",
  conflict: "This was already done. Refresh to see the latest state.",
  closed: "This submission is closed, so nothing more can be sent.",
  validation: "Something in the form needs fixing. Check the highlighted fields and try again.",
  server: "Something went wrong on our side. Please try again in a moment.",
  unknown: "Something went wrong. Please try again.",
};

/**
 * Plain-language message for any thrown error. A safe server message wins
 * for validation/conflict/not-found (it knows the specifics, e.g. which
 * file type is allowed); transport problems always use our own copy so a
 * student never sees "Failed to fetch" or a raw status code.
 */
export function friendlyError(err: unknown, fallback?: string): string {
  const kind = errorKind(err);
  if (err instanceof ApiError && err.serverMessage) {
    if (kind === "validation" || kind === "conflict" || kind === "not_found" || kind === "closed") {
      return err.serverMessage;
    }
    if (kind === "rate_limited" && /wait/i.test(err.serverMessage)) return err.serverMessage;
  }
  if (kind !== "unknown") return KIND_COPY[kind];
  if (fallback) return fallback;
  if (err instanceof Error && err.message && !/failed to fetch|networkerror|load failed/i.test(err.message)) {
    return err.message;
  }
  return KIND_COPY.unknown;
}

/** True when retrying the same action could reasonably succeed. */
export function isRetryable(err: unknown): boolean {
  const kind = errorKind(err);
  return kind === "offline" || kind === "server" || kind === "rate_limited" || kind === "unknown";
}
