import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bucketMonitorSeries,
  changePercent,
  csvCell,
  healthScore,
  formatBytes,
  lagosDateKey,
  lagosDayStart,
  landingPathForRole,
  monitorSearchTerm,
  monitorSeriesRange,
  resolveMonitorRole,
  roleAtLeast,
} from "../src/services/monitor.js";
import { sanitizeMessage } from "../src/services/errorEvents.js";

describe("monitor RBAC", () => {
  it("env-configured owner email resolves to owner, case-insensitive", () => {
    const env = { MONITOR_OWNER_EMAILS: "owner@example.com" };
    expect(resolveMonitorRole("Owner@Example.com", null, env, true)).toBe("owner");
    expect(resolveMonitorRole("owner@example.com", "support", env, true)).toBe("owner");
  });

  it("no env owner list means no default owner", () => {
    expect(resolveMonitorRole("owner@example.com", null, {})).toBeNull();
    const env = { MONITOR_OWNER_EMAILS: "boss@example.com, two@example.com" };
    expect(resolveMonitorRole("two@example.com", null, env, true)).toBe("owner");
    expect(resolveMonitorRole("other@example.com", null, env)).toBeNull();
  });

  it("staff roles land on staff dashboard, normal users on workspaces", () => {
    expect(landingPathForRole("owner")).toBe("/monitor");
    expect(landingPathForRole("admin")).toBe("/monitor");
    expect(landingPathForRole("support")).toBe("/monitor");
    expect(landingPathForRole(null)).toBe("/workspaces");
  });

  it("table roles resolve, strangers and bad values are denied", () => {
    expect(resolveMonitorRole("a@example.com", "admin", {}, true)).toBe("admin");
    expect(resolveMonitorRole("a@example.com", "support", {}, true)).toBe("support");
    expect(resolveMonitorRole("a@example.com", null, {})).toBeNull();
    expect(resolveMonitorRole("a@example.com", "superuser", {})).toBeNull();
    expect(resolveMonitorRole(null, "owner", {})).toBeNull();
  });

  it("role ranking: support view, admin resolve, owner full", () => {
    expect(roleAtLeast("support", "support")).toBe(true);
    expect(roleAtLeast("support", "admin")).toBe(false);
    expect(roleAtLeast("admin", "admin")).toBe(true);
    expect(roleAtLeast("admin", "owner")).toBe(false);
    expect(roleAtLeast("owner", "owner")).toBe(true);
    expect(roleAtLeast(null, "support")).toBe(false);
  });
});

describe("monitor helpers", () => {
  it("Lagos day start is 23:00 UTC the day before", () => {
    // 2026-12-13 13:34 Lagos = 12:34 UTC; Lagos midnight = 2026-12-12 23:00 UTC.
    expect(lagosDayStart(new Date("2026-12-13T12:34:00Z")).toISOString()).toBe(
      "2026-12-12T23:00:00.000Z"
    );
    // 00:30 Lagos on the 13th = 23:30 UTC on the 12th, same Lagos day.
    expect(lagosDayStart(new Date("2026-12-12T23:30:00Z")).toISOString()).toBe(
      "2026-12-12T23:00:00.000Z"
    );
  });

  it("formats storage bytes honestly", () => {
    expect(formatBytes(null)).toBeNull();
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("sanitizes secrets out of stored error messages", () => {
    expect(sanitizeMessage("failed Bearer abc.def-123 end")).not.toContain("abc.def");
    expect(sanitizeMessage("api_key=sk-live-123 broken")).not.toContain("sk-live");
    expect(sanitizeMessage("x".repeat(900))).toHaveLength(500);
  });
});

describe("monitor time series", () => {
  const now = new Date("2026-12-13T12:34:00Z"); // 13:34 in Lagos

  it("uses an inclusive 7 or 30 Lagos-day window", () => {
    expect(monitorSeriesRange(7, now)).toEqual({
      start: new Date("2026-12-06T23:00:00.000Z"),
      end: new Date("2026-12-13T23:00:00.000Z"),
    });
    expect(monitorSeriesRange(30, now).start.toISOString()).toBe(
      "2026-11-13T23:00:00.000Z"
    );
  });

  it("buckets by Lagos calendar day, including after UTC midnight", () => {
    expect(lagosDateKey("2026-12-12T23:30:00Z")).toBe("2026-12-13");
    const series = bucketMonitorSeries(
      7,
      {
        submissions: [
          "2026-12-06T23:30:00Z", // 00:30 Lagos on 7 Dec
          "2026-12-12T23:30:00Z", // 00:30 Lagos on 13 Dec
          "2026-12-13T10:00:00Z",
          null,
          "not-a-date",
        ],
        quizzes: ["2026-12-13T11:00:00Z"],
        errors: [],
      },
      now
    );
    expect(series).toHaveLength(7);
    expect(series[0]).toEqual({
      date: "2026-12-07",
      submissions: 1,
      quizzes: 0,
      errors: 0,
      attempts: null,
    });
    expect(series[6]).toEqual({
      date: "2026-12-13",
      submissions: 2,
      quizzes: 1,
      errors: 0,
      attempts: null,
    });
  });

  it("keeps unavailable sources null instead of inventing zeros", () => {
    const series = bucketMonitorSeries(
      7,
      { submissions: [], quizzes: null, errors: null },
      now
    );
    expect(series.every((point) => point.submissions === 0)).toBe(true);
    expect(series.every((point) => point.quizzes === null)).toBe(true);
    expect(series.every((point) => point.errors === null)).toBe(true);
  });
});

describe("monitor migration contract", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const sql = readFileSync(
    join(here, "../../database/migrations/20261213_monitor.sql"),
    "utf8"
  ).toLowerCase();

  it("creates error_events and monitor_roles additively", () => {
    expect(sql).toContain("create table if not exists public.error_events");
    expect(sql).toContain("create table if not exists public.monitor_roles");
    expect(sql).toContain("add column if not exists resolved_at");
  });

  it("drops and recreates checks so old live rules cannot survive", () => {
    expect(sql).toContain("drop constraint if exists error_events_kind_check");
    expect(sql).toContain("'server_error','auth_failure','rate_limit','ai_generation','ai_failure'");
    expect(sql).toContain("drop constraint if exists monitor_roles_role_check");
    expect(sql).toContain("check (role in ('owner','admin','support'))");
  });

  it("enables RLS and reloads the PostgREST schema cache", () => {
    expect(sql).toContain("alter table public.error_events enable row level security");
    expect(sql).toContain("alter table public.monitor_roles enable row level security");
    expect(sql).toContain("notify pgrst, 'reload schema'");
  });
});

describe("premium monitor helpers", () => {
  it("change percent is honest when yesterday is zero or unavailable", () => {
    expect(changePercent(10, 5)).toBe(100);
    expect(changePercent(3, 0)).toBeNull();
    expect(changePercent(null, 5)).toBeNull();
  });
  it("health score reflects current checks and error rate", () => {
    expect(healthScore({frontend:"up",backend:"up",database:"up"}, 0)).toBe(100);
    expect(healthScore({frontend:"down",backend:"up",database:"up"}, 10)).toBe(55);
  });
  it("csv cells are escaped for support export", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell("=2+2")).toBe("'=2+2");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });
  it("user search term strips filter syntax", () => {
    expect(monitorSearchTerm("  a%b_c,d(e) ")).toBe("abcde");
    expect(monitorSearchTerm(null)).toBe("");
    expect(monitorSearchTerm("person@example.com")).toBe("person@example.com");
  });
  it("notes migration is additive with RLS", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const sql = readFileSync(join(here, "../../database/migrations/20261213_monitor_notes.sql"), "utf8").toLowerCase();
    expect(sql).toContain("create table if not exists public.monitor_notes");
    expect(sql).toContain("enable row level security");
  });
});

import { averageScore, evaluateAlerts } from "../src/services/monitorPages.js";
describe("owner monitor pages", () => {
  it("alerts only from real counts crossing thresholds", () => {
    const alerts = evaluateAlerts({ unresolvedErrors: 6, failedLoginsToday: null, rateLimitsToday: 0, maintenanceActive: false, errorThreshold: 5, failedLoginThreshold: 10 });
    expect(alerts[0].level).toBe("critical");
    expect(evaluateAlerts({ unresolvedErrors: null, failedLoginsToday: null, rateLimitsToday: null, maintenanceActive: false, errorThreshold: 5, failedLoginThreshold: 10 })[0].title).toBe("No active alerts");
  });
  it("average quiz score ignores unsubmitted or invalid rows", () => {
    expect(averageScore([{score:8,total_marks:10},{score:null,total_marks:10},{score:5,total_marks:0}])).toBe(80);
    expect(averageScore([])).toBeNull();
  });
  it("monitor pages migration is additive with RLS", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const sql = readFileSync(join(here, "../../database/migrations/20261213_monitor_pages.sql"), "utf8").toLowerCase();
    expect(sql).toContain("create table if not exists public.backup_records");
    expect(sql).toContain("alert_error_threshold");
    expect(sql).toContain("enable row level security");
  });
});
