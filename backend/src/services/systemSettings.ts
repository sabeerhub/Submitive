import { supabase } from "../config/supabase.js";

export interface SystemSettings {
  maintenance_enabled: boolean;
  maintenance_message: string;
  maintenance_starts_at: string | null;
  maintenance_ends_at: string | null;
  quizy_enabled: boolean;
  ai_enabled: boolean;
  submissions_enabled: boolean;
  announcement_enabled: boolean;
  announcement_text: string;
  updated_by: string | null;
  updated_at: string | null;
  alert_email_enabled: boolean;
  alert_error_threshold: number;
  alert_failed_login_threshold: number;
}

export const DEFAULT_SETTINGS: SystemSettings = {
  maintenance_enabled: false,
  maintenance_message: "Submitiv is down for a short maintenance. Please try again soon.",
  maintenance_starts_at: null,
  maintenance_ends_at: null,
  quizy_enabled: true,
  ai_enabled: true,
  submissions_enabled: true,
  announcement_enabled: false,
  announcement_text: "",
  updated_by: null,
  updated_at: null,
  alert_email_enabled: true,
  alert_error_threshold: 5,
  alert_failed_login_threshold: 10,
};

export function normalizeSettings(row: Record<string, unknown> | null | undefined): SystemSettings {
  if (!row) return { ...DEFAULT_SETTINGS };
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const text = (v: unknown, fallback: string) => (typeof v === "string" && v.trim() ? v : fallback);
  const stamp = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
  return {
    maintenance_enabled: bool(row.maintenance_enabled, false),
    maintenance_message: text(row.maintenance_message, DEFAULT_SETTINGS.maintenance_message),
    maintenance_starts_at: stamp(row.maintenance_starts_at),
    maintenance_ends_at: stamp(row.maintenance_ends_at),
    quizy_enabled: bool(row.quizy_enabled, true),
    ai_enabled: bool(row.ai_enabled, true),
    submissions_enabled: bool(row.submissions_enabled, true),
    announcement_enabled: bool(row.announcement_enabled, false),
    announcement_text: typeof row.announcement_text === "string" ? row.announcement_text : "",
    updated_by: typeof row.updated_by === "string" ? row.updated_by : null,
    updated_at: stamp(row.updated_at),
    alert_email_enabled: bool(row.alert_email_enabled, true),
    alert_error_threshold: typeof row.alert_error_threshold === "number" ? row.alert_error_threshold : 5,
    alert_failed_login_threshold: typeof row.alert_failed_login_threshold === "number" ? row.alert_failed_login_threshold : 10,
  };
}

/** Maintenance is live only when switched on and inside its window (if set). */
export function isMaintenanceActive(settings: SystemSettings, now: Date = new Date()): boolean {
  if (!settings.maintenance_enabled) return false;
  const t = now.getTime();
  if (settings.maintenance_starts_at && t < Date.parse(settings.maintenance_starts_at)) return false;
  if (settings.maintenance_ends_at && t >= Date.parse(settings.maintenance_ends_at)) return false;
  return true;
}

export interface GateDecision { blocked: boolean; status: number; error: string; maintenance?: boolean }

/**
 * Backend gate for maintenance + feature toggles.
 * Auth, Monitor and health always pass, so the owner can still sign in
 * and open Monitor while the system is down for everyone else.
 */
export function gateDecision(
  settings: SystemSettings,
  method: string,
  path: string,
  now: Date = new Date()
): GateDecision {
  const open: GateDecision = { blocked: false, status: 200, error: "" };
  let clean = path.split("?")[0];
  try { clean = decodeURIComponent(clean); } catch { /* malformed encoding: keep raw, routes will 404 */ }
  clean = clean.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  const parts: string[] = [];
  for (const seg of clean.split("/")) { if (seg === "..") parts.pop(); else if (seg && seg !== ".") parts.push(seg); }
  clean = ("/" + parts.join("/")).toLowerCase();
  if (
    clean === "/health" ||
    clean === "/api/auth" || clean.startsWith("/api/auth/") ||
    clean === "/api/monitor" || clean.startsWith("/api/monitor/") ||
    clean === "/api/system/status"
  ) return open;

  if (isMaintenanceActive(settings, now)) {
    return { blocked: true, status: 503, error: settings.maintenance_message, maintenance: true };
  }
  if (!settings.quizy_enabled && (clean === "/api/quiz" || clean.startsWith("/api/quiz/"))) {
    return { blocked: true, status: 503, error: "Quizy is paused right now. Please try again later." };
  }
  if (!settings.ai_enabled && method === "POST" && clean === "/api/quiz/generate") {
    return { blocked: true, status: 503, error: "AI question generation is paused right now. You can still add questions yourself." };
  }
  if (!settings.submissions_enabled &&
      ((method === "POST" && clean === "/api/submissions") ||
       (method === "PATCH" && /^\/api\/submissions\/[^/]+\/finalize$/.test(clean)) ||
       (method === "POST" && /^\/api\/submissions\/[^/]+\/files(\/sign)?$/.test(clean)))) {
    return { blocked: true, status: 503, error: "Submissions are paused right now. Please try again later." };
  }
  return open;
}

let cache: { at: number; settings: SystemSettings; available: boolean } | null = null;
const CACHE_MS = 10_000;

/** Cached settings read. Fails open to defaults if the table is not migrated. */
export async function getSystemSettings(): Promise<{ settings: SystemSettings; available: boolean }> {
  if (cache && Date.now() - cache.at < CACHE_MS) {
    return { settings: cache.settings, available: cache.available };
  }
  try {
    const { data, error } = await supabase
      .from("system_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    const settings = normalizeSettings(data as Record<string, unknown> | null);
    cache = { at: Date.now(), settings, available: true };
    return { settings, available: true };
  } catch {
    cache = { at: Date.now(), settings: { ...DEFAULT_SETTINGS }, available: false };
    return { settings: cache.settings, available: false };
  }
}

export function invalidateSettingsCache(): void {
  cache = null;
}
