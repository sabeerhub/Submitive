import { supabase } from "../config/supabase.js";

export type ErrorEventKind =
  | "server_error"
  | "auth_failure"
  | "rate_limit"
  | "ai_generation"
  | "ai_failure";

/** Strip anything that looks like a token/secret before storing a message. */
export function sanitizeMessage(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [hidden]")
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, "$1=[hidden]")
    .slice(0, 500);
}

/**
 * Fire-and-forget event capture for the Monitor dashboard.
 * Never throws and never blocks the response: if the error_events table
 * has not been migrated yet, the insert fails silently and Monitor shows
 * that section as unavailable instead of inventing data.
 */
export function recordEvent(event: {
  kind: ErrorEventKind;
  method?: string;
  path?: string;
  status?: number;
  message?: string;
  actorEmail?: string | null;
  metadata?: Record<string, unknown>;
}): void {
  void (async () => {
    try {
      await supabase.from("error_events").insert({
        kind: event.kind,
        method: event.method ?? null,
        path: event.path ? event.path.split("?")[0].replace(/\/(invites)\/[^/]+/g,"/$1/[hidden]").slice(0, 300) : null,
        status: event.status ?? null,
        message: event.message ? sanitizeMessage(event.message) : null,
        actor_email: event.actorEmail ? event.actorEmail.toLowerCase() : null,
        metadata: event.metadata ?? {},
      });
    } catch {
      // Table not migrated yet or database unreachable — Monitor stays honest.
    }
  })();
}

/** In-memory request metrics since this backend process started. */
const startedAt = Date.now();
let requestCount = 0;
let errorCount = 0;
const durations: number[] = [];

export function noteRequest(durationMs: number, status: number): void {
  requestCount += 1;
  if (status >= 500) errorCount += 1;
  durations.push(durationMs);
  if (durations.length > 500) durations.shift();
}

export function requestMetrics() {
  const sorted = [...durations].sort((a, b) => a - b);
  const avg = durations.length
    ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length)
    : null;
  const p95 = sorted.length
    ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))])
    : null;
  return {
    since: new Date(startedAt).toISOString(),
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    requests: requestCount,
    server_errors: errorCount,
    error_rate_percent:
      requestCount > 0 ? Math.round((errorCount / requestCount) * 1000) / 10 : null,
    avg_response_ms: avg,
    p95_response_ms: p95,
  };
}
