import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatBytes,
  lagosDayStart,
  resolveMonitorRole,
  roleAtLeast,
} from "../src/services/monitor.js";
import { sanitizeMessage } from "../src/services/errorEvents.js";

describe("monitor RBAC", () => {
  it("founding owner email always resolves to owner, case-insensitive", () => {
    expect(resolveMonitorRole("MustaphaAbdulsalam1666@gmail.com", null, {})).toBe("owner");
    expect(resolveMonitorRole("mustaphaabdulsalam1666@gmail.com", "support", {})).toBe("owner");
  });

  it("env owner list overrides the default", () => {
    const env = { MONITOR_OWNER_EMAILS: "boss@example.com, two@example.com" };
    expect(resolveMonitorRole("two@example.com", null, env)).toBe("owner");
    expect(resolveMonitorRole("mustaphaabdulsalam1666@gmail.com", null, env)).toBeNull();
  });

  it("table roles resolve, strangers and bad values are denied", () => {
    expect(resolveMonitorRole("a@example.com", "admin", {})).toBe("admin");
    expect(resolveMonitorRole("a@example.com", "support", {})).toBe("support");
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
