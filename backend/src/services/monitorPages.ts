export interface AlertInput {
  unresolvedErrors: number | null;
  failedLoginsToday: number | null;
  rateLimitsToday: number | null;
  maintenanceActive: boolean;
  errorThreshold: number;
  failedLoginThreshold: number;
}
export interface AlertItem { level: "critical" | "warning" | "info"; title: string; detail: string }

/** Pure alert rules: unavailable counts never become fake alerts. */
export function evaluateAlerts(input: AlertInput): AlertItem[] {
  const alerts: AlertItem[] = [];
  if (input.maintenanceActive) alerts.push({ level: "warning", title: "Maintenance mode is on", detail: "Public users see the maintenance page. Owner bypass still works." });
  if (input.unresolvedErrors !== null && input.unresolvedErrors >= input.errorThreshold)
    alerts.push({ level: "critical", title: "Many unresolved errors", detail: `${input.unresolvedErrors} unresolved errors. Threshold is ${input.errorThreshold}.` });
  else if (input.unresolvedErrors !== null && input.unresolvedErrors > 0)
    alerts.push({ level: "info", title: "Unresolved errors waiting", detail: `${input.unresolvedErrors} unresolved error${input.unresolvedErrors === 1 ? "" : "s"}.` });
  if (input.failedLoginsToday !== null && input.failedLoginsToday >= input.failedLoginThreshold)
    alerts.push({ level: "warning", title: "Many failed logins today", detail: `${input.failedLoginsToday} failed logins. Threshold is ${input.failedLoginThreshold}.` });
  if (input.rateLimitsToday !== null && input.rateLimitsToday > 0)
    alerts.push({ level: "info", title: "Rate limits blocked requests", detail: `${input.rateLimitsToday} blocked today.` });
  if (alerts.length === 0) alerts.push({ level: "info", title: "No active alerts", detail: "Nothing crossed its threshold when this page loaded." });
  return alerts;
}

export function averageScore(rows: Array<{ score: number | string | null; total_marks: number | string | null }>): number | null {
  const percents = rows.flatMap((row) => {
    const score = Number(row.score); const total = Number(row.total_marks);
    return row.score !== null && row.total_marks !== null && total > 0 ? [(score / total) * 100] : [];
  });
  if (!percents.length) return null;
  return Math.round((percents.reduce((a, b) => a + b, 0) / percents.length) * 10) / 10;
}
