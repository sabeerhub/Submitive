// Monitor pages: every nav item is its own route so back, refresh and
// deep links land on the exact page. Overview is the bare /monitor path.
export const MONITOR_PAGES = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "workspaces", label: "Workspaces" },
  { id: "submissions", label: "Submissions" },
  { id: "quizzes", label: "Quizy" },
  { id: "alerts", label: "Alerts" },
  { id: "audit", label: "Audit" },
  { id: "backup", label: "Backup" },
  { id: "health", label: "Health" },
  { id: "errors", label: "Errors" },
  { id: "security", label: "Security" },
  { id: "usage", label: "Usage" },
  { id: "system", label: "System" },
  { id: "notes", label: "Notes" },
  { id: "access", label: "Access" },
  { id: "settings", label: "Settings" },
] as const;

export type MonitorPageId = (typeof MONITOR_PAGES)[number]["id"];

export function monitorPathForPage(id: MonitorPageId): string {
  return id === "overview" ? "/monitor" : `/monitor/${id}`;
}

/** Returns the page for a pathname, or null when it is not a Monitor page. */
export function monitorPageFromPath(pathname: string): MonitorPageId | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/monitor") return "overview";
  const match = clean.match(/^\/monitor\/([a-z]+)$/);
  if (!match) return null;
  const page = MONITOR_PAGES.find((item) => item.id === match[1]);
  return page ? page.id : null;
}
