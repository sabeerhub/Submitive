import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SETTINGS,
  gateDecision,
  isMaintenanceActive,
  normalizeSettings,
  type SystemSettings,
} from "../src/services/systemSettings.js";

const at = (iso: string) => new Date(iso);
const withSettings = (patch: Partial<SystemSettings>): SystemSettings => ({
  ...DEFAULT_SETTINGS,
  ...patch,
});

describe("maintenance window", () => {
  it("is off by default and when switched off", () => {
    expect(isMaintenanceActive(DEFAULT_SETTINGS)).toBe(false);
    expect(isMaintenanceActive(withSettings({ maintenance_enabled: false }))).toBe(false);
  });
  it("is live immediately when on with no window", () => {
    expect(isMaintenanceActive(withSettings({ maintenance_enabled: true }))).toBe(true);
  });
  it("respects a scheduled window", () => {
    const s = withSettings({
      maintenance_enabled: true,
      maintenance_starts_at: "2026-12-14T02:00:00.000Z",
      maintenance_ends_at: "2026-12-14T04:00:00.000Z",
    });
    expect(isMaintenanceActive(s, at("2026-12-14T01:59:00Z"))).toBe(false);
    expect(isMaintenanceActive(s, at("2026-12-14T02:00:00Z"))).toBe(true);
    expect(isMaintenanceActive(s, at("2026-12-14T03:59:00Z"))).toBe(true);
    expect(isMaintenanceActive(s, at("2026-12-14T04:00:00Z"))).toBe(false);
  });
});

describe("system gate", () => {
  const down = withSettings({ maintenance_enabled: true, maintenance_message: "Back soon." });
  it("blocks the public system during maintenance with the owner message", () => {
    const d = gateDecision(down, "GET", "/api/forms/public/abc");
    expect(d.blocked).toBe(true);
    expect(d.status).toBe(503);
    expect(d.error).toBe("Back soon.");
    expect(d.maintenance).toBe(true);
  });
  it("owner bypass: auth, monitor and health always pass", () => {
    for (const path of ["/health", "/api/auth/me", "/api/auth/bootstrap", "/api/monitor/overview", "/api/monitor/settings", "/api/system/status"]) {
      expect(gateDecision(down, "GET", path).blocked).toBe(false);
    }
  });
  it("encoded and dot-segment paths cannot bypass maintenance", () => {
    expect(gateDecision(down, "GET", "/api/auth/../forms/abc").blocked).toBe(true);
    expect(gateDecision(down, "GET", "/api%2fforms%2fabc").blocked).toBe(true);
    expect(gateDecision(down, "GET", "//api//forms//abc").blocked).toBe(true);
  });
  it("feature toggles block only their own surface", () => {
    const noQuizy = withSettings({ quizy_enabled: false });
    expect(gateDecision(noQuizy, "GET", "/api/quiz/public/abc").blocked).toBe(true);
    expect(gateDecision(noQuizy, "POST", "/api/submissions").blocked).toBe(false);

    const noAi = withSettings({ ai_enabled: false });
    expect(gateDecision(noAi, "POST", "/api/quiz/generate").blocked).toBe(true);
    expect(gateDecision(noAi, "POST", "/api/quiz/").blocked).toBe(false);

    const noSubs = withSettings({ submissions_enabled: false });
    expect(gateDecision(noSubs, "POST", "/api/submissions").blocked).toBe(true);
    expect(gateDecision(noSubs, "PATCH", "/api/submissions/abc/finalize").blocked).toBe(true);
    expect(gateDecision(noSubs, "POST", "/api/submissions/abc/files/sign").blocked).toBe(true);
    expect(gateDecision(noSubs, "POST", "/api/submissions/track").blocked).toBe(false);
    expect(gateDecision(noSubs, "GET", "/api/submissions/manage").blocked).toBe(false);
  });
  it("everything passes with default settings", () => {
    expect(gateDecision(DEFAULT_SETTINGS, "POST", "/api/submissions").blocked).toBe(false);
    expect(gateDecision(DEFAULT_SETTINGS, "GET", "/api/quiz/public/abc").blocked).toBe(false);
  });
});

describe("settings normalization and migration", () => {
  it("falls back to safe defaults for missing or bad rows", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = normalizeSettings({ maintenance_enabled: "yes", quizy_enabled: false, maintenance_starts_at: "junk" });
    expect(s.maintenance_enabled).toBe(false);
    expect(s.quizy_enabled).toBe(false);
    expect(s.maintenance_starts_at).toBeNull();
  });
  it("migration is additive with RLS and audit table", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const sql = readFileSync(
      join(here, "../../database/migrations/20261213_system_settings.sql"), "utf8"
    ).toLowerCase();
    expect(sql).toContain("create table if not exists public.system_settings");
    expect(sql).toContain("create table if not exists public.monitor_audit");
    expect(sql).toContain("alter table public.system_settings enable row level security");
    expect(sql).toContain("on conflict (id) do nothing");
  });
});
