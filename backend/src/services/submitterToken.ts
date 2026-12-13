import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Separate submitter capability token. The submission UUID alone must not
 * authorize finalize / file sign / file register: creation returns this
 * random token once, only its SHA-256 hash is stored, and the public
 * mutation routes require it in the x-submitter-token header.
 * Legacy rows (hash null, created before the migration) stay usable so
 * in-flight submissions are not stranded.
 */
export function newSubmitterToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashSubmitterToken(raw) };
}

export function hashSubmitterToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function submitterTokenMatches(
  storedHash: string | null | undefined,
  presented: string | undefined
): boolean {
  if (!storedHash) return true; // legacy in-flight submission
  if (!presented) return false;
  const a = Buffer.from(storedHash);
  const b = Buffer.from(hashSubmitterToken(presented));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** True when an insert/select failed only because the column is not migrated yet. */
export function isMissingTokenColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /submitter_token_hash/.test(error.message ?? "")
  );
}
