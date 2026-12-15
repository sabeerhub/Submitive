import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolveMonitorRole, csvCell } from "../src/services/monitor.js";
import { gateDecision, DEFAULT_SETTINGS } from "../src/services/systemSettings.js";
import { neutralizeCsvCell } from "../src/utils/csvSafety.js";
import { normalizeQuizRegistration } from "../src/services/quiz.js";
import { normalizeRegistrationNumber } from "../src/services/tracking.js";
import { safeOriginalName } from "../src/utils/fileSafety.js";

describe("breaker hardening", () => {
  it("unverified env owner gets no Monitor role", () => {
    const env = { MONITOR_OWNER_EMAILS: "owner@example.com" } as NodeJS.ProcessEnv;
    expect(resolveMonitorRole("owner@example.com", null, env, false)).toBeNull();
    expect(resolveMonitorRole("owner@example.com", null, env, true)).toBe("owner");
  });
  it("feature gate cannot be bypassed by case or trailing slash", () => {
    const s = { ...DEFAULT_SETTINGS, submissions_enabled: false, quizy_enabled: false, ai_enabled: false };
    expect(gateDecision(s, "POST", "/API/SUBMISSIONS/").blocked).toBe(true);
    expect(gateDecision(s, "PATCH", "/api/submissions/x/FINALIZE/").blocked).toBe(true);
    expect(gateDecision(s, "GET", "/api/quiz").blocked).toBe(true);
    expect(gateDecision(s, "POST", "/API/QUIZ/GENERATE/").blocked).toBe(true);
  });
  it("csv leading-space formulas neutralized", () => {
    for (const v of [" =2+2", " +2+2", " @SUM(A1)", " |calc", " %calc"]) {
      expect(neutralizeCsvCell(v).startsWith("'")).toBe(true);
      expect(csvCell(v)).toContain("'");
    }
  });
  it("registration punctuation variants collapse", () => {
    expect(normalizeQuizRegistration("FUD.IT_001")).toBe(normalizeQuizRegistration("FUD-IT/001"));
    expect(normalizeRegistrationNumber("FUD IT 001")).toBe("FUDIT001");
  });
  it("zip entry name cannot traverse or change extension", () => {
    expect(safeOriginalName("../../evil.exe", "pdf")).toBe("evil.pdf");
    expect(safeOriginalName("invoice.pdf.exe", "pdf")).toBe("invoice.pdf.pdf");
  });
  it("RLS migration covers owners/all public tables", () => {
    const sql = readFileSync(new URL("../../database/migrations/20261215_breaker_hardening.sql", import.meta.url), "utf8");
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("revoke all");
    expect(sql).toContain("anon, authenticated");
  });
});
