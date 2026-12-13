import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  hashSubmitterToken,
  isMissingTokenColumn,
  newSubmitterToken,
  submitterTokenMatches,
} from "../src/services/submitterToken.js";
import { maskEmail, maskName, maskRegistration, redactEmails } from "../src/services/monitor.js";

describe("submitter token", () => {
  it("only the exact token matches its stored hash", () => {
    const t = newSubmitterToken();
    expect(t.hash).toBe(hashSubmitterToken(t.raw));
    expect(t.hash).not.toContain(t.raw);
    expect(submitterTokenMatches(t.hash, t.raw)).toBe(true);
    expect(submitterTokenMatches(t.hash, "wrong")).toBe(false);
    expect(submitterTokenMatches(t.hash, undefined)).toBe(false);
  });
  it("legacy rows without a hash stay usable; missing column is detected", () => {
    expect(submitterTokenMatches(null, undefined)).toBe(true);
    expect(isMissingTokenColumn({ code: "PGRST204", message: "submitter_token_hash" })).toBe(true);
    expect(isMissingTokenColumn({ code: "23505", message: "duplicate" })).toBe(false);
  });
});

describe("support PII masking", () => {
  it("masks email, name and registration number", () => {
    expect(maskEmail("student@example.com")).toBe("s***@example.com");
    expect(maskName("Ada Lovelace")).toBe("A*** L***");
    expect(maskRegistration("FUD/CSC/21/001")).toBe("***001");
    expect(maskEmail(null)).toBeNull();
  });
  it("redacts emails inside audit detail", () => {
    expect(redactEmails({ target_email: "a@b.com", nested: ["c@d.com"] })).toEqual({
      target_email: "a***@b.com",
      nested: ["c***@d.com"],
    });
  });
});

describe("audit mediums migration contract", () => {
  const sql = readFileSync(
    new URL("../../database/migrations/20261213_audit_mediums.sql", import.meta.url),
    "utf8"
  );
  it("adds token hash and transactional replacement functions", () => {
    expect(sql).toContain("add column if not exists submitter_token_hash");
    expect(sql).toContain("create or replace function public.replace_form_fields");
    expect(sql).toContain("create or replace function public.replace_quiz_questions");
    expect(sql).toContain("FORM_FIELD_IN_USE");
    expect(sql).toContain("QUIZ_LOCKED");
    expect(sql).toContain("revoke all on function public.replace_form_fields");
  });
});
