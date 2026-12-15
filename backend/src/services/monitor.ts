export type MonitorRole = "owner" | "admin" | "support";

const ROLE_RANK: Record<MonitorRole, number> = { support: 1, admin: 2, owner: 3 };

export function isMonitorRole(value: unknown): value is MonitorRole {
  return value === "owner" || value === "admin" || value === "support";
}

/** Where a signed-in user lands: staff roles to their dashboard, everyone else to workspaces. */
export function landingPathForRole(role: MonitorRole | null): string {
  return role ? "/monitor" : "/workspaces";
}

export function roleAtLeast(role: MonitorRole | null, minimum: MonitorRole): boolean {
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/**
 * Owner emails with Monitor owner access, configured only on the server
 * with MONITOR_OWNER_EMAILS (comma separated). No default: when the env
 * var is unset, nobody gets owner access this way. Never sent to client.
 */
export function monitorOwnerEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromEnv = (env.MONITOR_OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return fromEnv;
}

export function resolveMonitorRole(
  email: string | null | undefined,
  tableRole: unknown,
  env: NodeJS.ProcessEnv = process.env,
  emailVerified = false
): MonitorRole | null {
  if (!email || !emailVerified) return null;
  if (monitorOwnerEmails(env).includes(email.trim().toLowerCase())) return "owner";
  return isMonitorRole(tableRole) ? tableRole : null;
}

/** Start of today in Africa/Lagos (UTC+1, no daylight saving) as a Date. */
export function lagosDayStart(now: Date = new Date()): Date {
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) - 60 * 60 * 1000
  );
}

export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

export type MonitorSeriesDays = 7 | 30;

export interface MonitorSeriesPoint {
  date: string;
  submissions: number | null;
  quizzes: number | null;
  errors: number | null;
  attempts: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar-day key in Africa/Lagos for an instant. */
export function lagosDateKey(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Inclusive Lagos-day window for Monitor charts: `start` is midnight at the
 * beginning of the first day and `end` is midnight after the last day.
 */
export function monitorSeriesRange(days: MonitorSeriesDays, now: Date = new Date()) {
  const today = lagosDayStart(now);
  const start = new Date(today.getTime() - (days - 1) * DAY_MS);
  const end = new Date(today.getTime() + DAY_MS);
  return { start, end };
}

/**
 * Bucket real timestamp rows into Lagos calendar days. A null input means
 * that source is unavailable, so every point stays null instead of becoming
 * a fake zero. Available sources are zero-filled for quiet days.
 */
export function bucketMonitorSeries(
  days: MonitorSeriesDays,
  rows: {
    submissions: Array<string | null | undefined> | null;
    quizzes: Array<string | null | undefined> | null;
    errors: Array<string | null | undefined> | null;
    attempts?: Array<string | null | undefined> | null;
  },
  now: Date = new Date()
): MonitorSeriesPoint[] {
  const { start } = monitorSeriesRange(days, now);
  const points: MonitorSeriesPoint[] = Array.from({ length: days }, (_, index) => ({
    date: lagosDateKey(new Date(start.getTime() + index * DAY_MS + 12 * 60 * 60 * 1000)),
    submissions: rows.submissions === null ? null : 0,
    quizzes: rows.quizzes === null ? null : 0,
    errors: rows.errors === null ? null : 0,
    attempts: !rows.attempts ? null : 0,
  }));
  const byDate = new Map(points.map((point) => [point.date, point]));

  const add = (
    values: Array<string | null | undefined> | null,
    key: "submissions" | "quizzes" | "errors" | "attempts"
  ) => {
    if (values === null) return;
    for (const value of values) {
      if (!value) continue;
      const point = byDate.get(lagosDateKey(value));
      if (point && point[key] !== null) point[key] += 1;
    }
  };

  add(rows.submissions, "submissions");
  add(rows.quizzes, "quizzes");
  add(rows.errors, "errors");
  add(rows.attempts ?? null, "attempts");
  return points;
}

/** Percent change today vs yesterday; null when yesterday is 0/unavailable (no fake %). */
export function changePercent(today: number|null, yesterday: number|null): number|null {
  if (today===null||yesterday===null||yesterday===0) return null;
  return Math.round(((today-yesterday)/yesterday)*100);
}
/** Current health score 0-100 from live checks + error rate. Not uptime history. */
export function healthScore(checks:{frontend:string;backend:string;database:string}, errorRatePercent:number|null): number {
  let score=0;
  if(checks.frontend==="up")score+=35;
  if(checks.backend==="up")score+=35;
  if(checks.database==="up")score+=30;
  if(errorRatePercent!==null) score-=Math.min(20, Math.round(errorRatePercent));
  return Math.max(0,Math.min(100,score));
}
export function csvCell(v:unknown):string{let t=String(v??"");if(/^\s*[=+\-@\t\r|%]/.test(t))t=`'${t}`;return /[",\n\r]/.test(t)?`"${t.replace(/"/g,'""')}"`:t;}

/** Safe search term for PostgREST ilike filters: strips filter syntax. */
export function monitorSearchTerm(value: unknown): string {
  return String(value ?? "").trim().slice(0, 120).replace(/[%_,()\\"]/g, "");
}

/** Support sees masked PII only; admin/owner see full values. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${(local ?? "").slice(0, 1)}***@${domain}`;
}
export function maskName(name: string | null | undefined): string | null {
  if (!name) return null;
  return name.trim().split(/\s+/).map((p) => `${p.slice(0, 1)}***`).join(" ");
}
export function maskRegistration(reg: string | null | undefined): string | null {
  if (!reg) return null;
  return reg.length <= 4 ? "***" : `***${reg.slice(-3)}`;
}
/** Redact every email inside an audit detail object (support view). */
export function redactEmails(value: unknown): unknown {
  if (typeof value === "string")
    return value.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, (m) => maskEmail(m) ?? "***");
  if (Array.isArray(value)) return value.map(redactEmails);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactEmails(v)]));
  return value;
}
