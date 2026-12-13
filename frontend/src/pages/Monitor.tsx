import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity, AlertTriangle, ArrowLeft, BarChart3, Coins, Database, Gauge,
  Download, Globe, HeartPulse, KeyRound, LayoutGrid, Menu, Settings as SettingsIcon, RefreshCw, Search, Server, ShieldCheck, StickyNote, Trash2, Users, X, Building2, Inbox, GraduationCap, Bell, ScrollText, Archive,
} from "lucide-react";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { Card } from "../components/ui/Card.js";
import { Button } from "../components/ui/Button.js";
import { Badge } from "../components/ui/Badge.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import { TextField } from "../components/ui/TextField.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { api } from "../lib/api.js";
import { useToast } from "../contexts/ToastContext.js";
import { monitorPageFromPath, monitorPathForPage, type MonitorPageId } from "../lib/monitorNav.js";

type Role = "owner" | "admin" | "support";
type Period = 7 | 30;

interface ErrorRow {
  id: string; kind: string; method: string | null; path: string | null;
  status: number | null; message: string | null; actor_email: string | null;
  resolved_at?: string | null; created_at: string;
}
interface Overview {
  role: Role;
  health_score: number;
  change_percent: Record<string, number | null>;
  generated_at: string;
  health: {
    frontend: { status: string; ms: number | null; url: string | null };
    backend: { status: string; uptime_seconds: number };
    database: { status: string; ms: number | null };
  };
  today: Record<string, number | null>;
  totals: Record<string, number | null>;
  errors: { recent: ErrorRow[] | null };
  security: { failed_logins_today: number | null; rate_limits_today: number | null; recent: ErrorRow[] | null };
  cost: {
    ai_generations_today: number | null; ai_generations_total: number | null;
    ai_failures_today: number | null; storage_label: string | null; note: string;
  };
  system: {
    deploy_version: string; node: string; since: string; uptime_seconds: number;
    requests: number; server_errors: number; error_rate_percent: number | null;
    avg_response_ms: number | null; p95_response_ms: number | null;
  };
}
interface SeriesPoint {
  date: string;
  submissions: number | null;
  quizzes: number | null;
  errors: number | null;
  attempts: number | null;
}
interface TimeSeries {
  days: Period;
  timezone: string;
  generated_at: string;
  unavailable: { submissions: boolean; quizzes: boolean; errors: boolean; attempts?: boolean };
  series: SeriesPoint[];
}
interface RoleRow { email: string; role: Role; granted_by: string | null; created_at: string }
interface UserRow { id: string; email: string; full_name: string | null; created_at: string; disabled?: boolean; anonymized?: boolean; workspaces: number | null }
interface UserDetail { id: string; email: string; full_name: string | null; created_at: string; disabled: boolean; anonymized: boolean;
  monitor_role: Role | null;
  firebase: { disabled: boolean; emailVerified: boolean; lastSignInAt: string | null; providers: string[] } | null;
  workspaces: Array<{ id: string; role: string; name: string; slug: string | null; is_workspace_owner: boolean }> }

const NAV: Array<{ id: MonitorPageId; label: string; icon: typeof Activity; ownerOnly?: boolean }> = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "users", label: "Users", icon: Users },
  { id: "workspaces", label: "Workspaces", icon: Building2 },
  { id: "submissions", label: "Submissions", icon: Inbox },
  { id: "quizzes", label: "Quizy", icon: GraduationCap },
  { id: "alerts", label: "Alerts", icon: Bell },
  { id: "audit", label: "Audit", icon: ScrollText },
  { id: "backup", label: "Backup", icon: Archive },
  { id: "health", label: "Health", icon: HeartPulse },
  { id: "errors", label: "Errors", icon: AlertTriangle },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "usage", label: "Usage", icon: Coins },
  { id: "system", label: "System", icon: Gauge },
  { id: "notes", label: "Notes", icon: StickyNote },
  { id: "access", label: "Access", icon: KeyRound, ownerOnly: true },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];
type SectionId = MonitorPageId;

const PAGE_HEADINGS: Record<Exclude<MonitorPageId, "overview">, { title: string; help: string }> = {
  users: { title: "Users.", help: "Real accounts, newest first." },
  workspaces: { title: "Workspaces.", help: "Every workspace in Submitiv, newest first." },
  submissions: { title: "Submissions.", help: "Every submission across all workspaces." },
  quizzes: { title: "Quizy.", help: "Every quiz, attempts and average score." },
  alerts: { title: "Alerts.", help: "What needs attention right now." },
  audit: { title: "Audit.", help: "Who changed what in this dashboard." },
  backup: { title: "Backup.", help: "Record counts and owner-verified backup checks." },
  health: { title: "Health.", help: "Checked when this page loads or refreshes." },
  errors: { title: "Errors.", help: "Last server and AI failures, newest first." },
  security: { title: "Security.", help: "Failed logins and rate-limit blocks today." },
  usage: { title: "Usage.", help: "Usage counts that drive the bills." },
  system: { title: "System.", help: "This backend process since its last restart." },
  notes: { title: "Notes.", help: "Shared notes for owner, admin and support." },
  access: { title: "Access.", help: "Who can open this dashboard, and what they can do." },
  settings: { title: "Settings.", help: "Maintenance, feature toggles and announcement. Owner controls." },
};

const num = (v: number | null | undefined) =>
  v === null || v === undefined ? "Unavailable" : v.toLocaleString();
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const uptime = (s: number) =>
  s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} hr` : `${Math.floor(s / 86400)} days`;
const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-NG", { month: "short", day: "numeric" });
const fullDayLabel = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-NG", {
    weekday: "short", month: "short", day: "numeric",
  });

function Sparkline({ values }: { values: Array<number | null> }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <p className="mt-2 text-xs text-ink-400">No trend yet</p>;
  const max = Math.max(...nums, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${26 - ((v ?? 0) / max) * 22}`).join(" ");
  return (
    <svg viewBox="0 0 100 28" className="mt-2 h-7 w-full" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="#DC2626" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
function ChangeChip({ value, invert = false }: { value: number | null | undefined; invert?: boolean }) {
  if (value === null || value === undefined) return <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-ink-600">New</span>;
  const good = invert ? value <= 0 : value >= 0;
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${good ? "bg-success-50 text-success-600" : "bg-primary-50 text-primary-700"}`}>{value > 0 ? "+" : ""}{value}%</span>;
}
function HealthRing({ score }: { score: number }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <div className="relative h-[92px] w-[92px] shrink-0" role="img" aria-label={`Health score ${score} of 100`}>
      <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
        <circle cx="42" cy="42" r={r} fill="none" stroke="#F3E8EA" strokeWidth="8" />
        <circle cx="42" cy="42" r={r} fill="none" stroke="#DC2626" strokeWidth="8" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (score / 100) * c} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-medium text-ink-900 tabular-nums">{score}</span>
        <span className="text-[10px] text-ink-400">of 100</span>
      </div>
    </div>
  );
}
function AnimatedSection({
  id, children, className = "",
}: {
  id: string; children: React.ReactNode; className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.section
      id={id}
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.42, ease: [0.16, 1, 0.3, 1] }}
      className={className}
    >
      {children}
    </motion.section>
  );
}

function SectionHeading({ icon: Icon, title, help, action }: {
  icon: typeof Activity; title: string; help: string; action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-primary-50 text-primary-700">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-medium leading-6 text-ink-900">{title}</h2>
          <p className="mt-0.5 text-sm leading-5 text-ink-600">{help}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0 py-1">
      <p className="truncate text-2xl font-medium leading-8 tracking-tight text-ink-900 tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs font-medium text-ink-600">{label}</p>
      {detail && <p className="mt-0.5 text-xs leading-4 text-ink-400">{detail}</p>}
    </div>
  );
}

function Toggle({ label, help, checked, disabled, onChange }: {
  label: string; help: string; checked: boolean; disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex min-h-[56px] items-center gap-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink-900">{label}</p>
        <p className="mt-0.5 text-xs leading-4 text-ink-400">{help}</p>
      </div>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label}
        disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors disabled:opacity-40 ${checked ? "bg-primary-600" : "bg-stone-200"}`}
      >
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-[24px]" : "left-1"}`} />
      </button>
    </div>
  );
}

function HealthCard({ icon: Icon, label, status, value, detail }: {
  icon: typeof Globe; label: string; status: string; value: string; detail: string;
}) {
  const up = status === "up";
  return (
    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <span className={`flex h-10 w-10 items-center justify-center rounded-full ${up ? "bg-success-50 text-success-600" : "bg-primary-50 text-primary-700"}`}>
          <Icon size={19} aria-hidden="true" />
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${up ? "bg-success-50 text-success-600" : "bg-ink-900 text-white"}`}>
          <span className="relative flex h-2 w-2" aria-hidden="true">
            {up && <span className="absolute inline-flex h-full w-full rounded-full bg-success-500 opacity-40 motion-safe:animate-ping" />}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${up ? "bg-success-500" : "bg-white"}`} />
          </span>
          {up ? "Operational" : status}
        </span>
      </div>
      <p className="mt-5 text-sm font-medium text-ink-600">{label}</p>
      <p className="mt-1 truncate text-2xl font-medium tracking-tight text-ink-900 tabular-nums">{value}</p>
      <p className="mt-1 truncate text-xs text-ink-400" title={detail}>{detail}</p>
    </Card>
  );
}

function EventList({ rows, empty, canResolve, onResolve }: {
  rows: ErrorRow[] | null; empty: string;
  canResolve?: boolean; onResolve?: (id: string) => void;
}) {
  if (rows === null) {
    return <p className="py-4 text-sm text-ink-600">Unavailable. Apply the Monitor database update, then refresh.</p>;
  }
  if (rows.length === 0) {
    return (
      <div className="flex items-center gap-3 rounded-card bg-stone-50 px-4 py-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success-50 text-success-600">
          <ShieldCheck size={16} aria-hidden="true" />
        </span>
        <p className="text-sm text-ink-600">{empty}</p>
      </div>
    );
  }
  return (
    <div className="divide-y divide-stone-100">
      {rows.map((row) => (
        <div key={row.id} className="flex items-start gap-3 py-3.5">
          <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${row.resolved_at ? "bg-success-500" : "bg-primary-600"}`} />
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-medium leading-5 text-ink-900">
              {row.method ?? ""} {row.path ?? row.kind}
              {row.status ? <span className="font-normal text-ink-400"> · {row.status}</span> : null}
            </p>
            {row.message && <p className="mt-0.5 break-words text-sm leading-5 text-ink-600">{row.message}</p>}
            <p className="mt-1 text-xs text-ink-400">
              {when(row.created_at)}{row.actor_email ? ` · ${row.actor_email}` : ""}
              {row.resolved_at ? " · Resolved" : ""}
            </p>
          </div>
          {canResolve && !row.resolved_at && onResolve && (
            <Button variant="outline" size="sm" onClick={() => onResolve(row.id)}>Resolve</Button>
          )}
        </div>
      ))}
    </div>
  );
}

function ChartTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: Array<{ dataKey?: string; value?: number | null }>;
  label?: string;
}) {
  if (!active || !payload?.length || !label) return null;
  const names: Record<string, string> = {
    submissions: "Submissions",
    quizzes: "Quizzes created",
    errors: "Errors",
  };
  return (
    <div className="min-w-44 rounded-card border border-stone-200 bg-white/95 px-3.5 py-3 shadow-md backdrop-blur">
      <p className="text-xs font-medium text-ink-900">{fullDayLabel(label)}</p>
      <div className="mt-2 space-y-1.5">
        {payload.map((item) => (
          <p key={String(item.dataKey)} className="flex items-center justify-between gap-5 text-xs text-ink-600">
            <span>{names[String(item.dataKey)] ?? String(item.dataKey)}</span>
            <span className="font-medium text-ink-900 tabular-nums">
              {item.value === null || item.value === undefined ? "Unavailable" : item.value.toLocaleString()}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

export default function Monitor() {
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const page = monitorPageFromPath(location.pathname);
  const reduceMotion = useReducedMotion();
  const [data, setData] = useState<Overview | null>(null);
  const [series, setSeries] = useState<TimeSeries | null>(null);
  const [seriesError, setSeriesError] = useState(false);
  const [period, setPeriod] = useState<Period>(30);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [founders, setFounders] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [seriesLoading, setSeriesLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("support");
  const [spark, setSpark] = useState<TimeSeries | null>(null);
  const [activity, setActivity] = useState<Array<{type:string;label:string;at:string}> | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [errQuery, setErrQuery] = useState("");
  const [errResults, setErrResults] = useState<ErrorRow[] | null>(null);
  const [notes, setNotes] = useState<Array<{id:string;author_email:string;body:string;created_at:string}> | null>(null);
  const [noteBody, setNoteBody] = useState("");
  const [usersData, setUsersData] = useState<{ total: number | null; new_today: number | null; new_7d: number | null; users: UserRow[] | null } | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [usersLoading, setUsersLoading] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserDetail | null>(null);
  const [userBusy, setUserBusy] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  type SysSettings = {
    maintenance_enabled: boolean; maintenance_message: string;
    maintenance_starts_at: string | null; maintenance_ends_at: string | null;
    quizy_enabled: boolean; ai_enabled: boolean; submissions_enabled: boolean;
    announcement_enabled: boolean; announcement_text: string;
    updated_by: string | null; updated_at: string | null;
  };
  const [sys, setSys] = useState<SysSettings | null>(null);
  const [sysAvailable, setSysAvailable] = useState(true);
  const [sysActive, setSysActive] = useState(false);
  const [audit, setAudit] = useState<Array<{ actor_email: string; action: string; created_at: string }> | null>(null);
  const [sysSaving, setSysSaving] = useState(false);
  const [confirmDown, setConfirmDown] = useState(false);
  const [ownerData, setOwnerData] = useState<any>(null);
  const [ownerQuery, setOwnerQuery] = useState("");
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [backupNote, setBackupNote] = useState("");

  const loadSeries = useCallback(async (days: Period) => {
    setSeriesLoading(true);
    try {
      const result = await api.get<TimeSeries>(`/monitor/timeseries?days=${days}`);
      setSeries(result);
      setSeriesError(false);
    } catch {
      setSeries(null);
      setSeriesError(true);
    } finally {
      setSeriesLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const overview = await api.get<Overview>("/monitor/overview");
      setData(overview);
      setError(null);
      if (overview.role === "owner") {
        const r = await api.get<{ roles: RoleRow[]; founding_owners: string[] }>("/monitor/roles")
          .catch(() => ({ roles: [], founding_owners: [] }));
        setRoles(r.roles);
        setFounders(r.founding_owners);
      }
    } catch (err) {
      setError("This page is not available.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api.get<TimeSeries>("/monitor/timeseries?days=7").then(setSpark).catch(() => setSpark(null));
    api.get<{activity: typeof activity}>("/monitor/activity").then((r) => setActivity(r.activity)).catch(() => setActivity(null));
    api.get<{notes: typeof notes}>("/monitor/notes").then((r) => setNotes(r.notes)).catch(() => setNotes(null));
  }, [data?.generated_at]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdOpen((v) => !v); }
      if (e.key === "Escape") { setCmdOpen(false); setDrawerOpen(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const loadUsers = useCallback(async (q: string) => {
    setUsersLoading(true);
    try {
      const r = await api.get<typeof usersData>(`/monitor/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      setUsersData(r);
    } catch {
      setUsersData({ total: null, new_today: null, new_7d: null, users: null });
    } finally {
      setUsersLoading(false);
    }
  }, []);
  useEffect(() => { if (page === "users") void loadUsers(""); }, [page, loadUsers, data?.generated_at]);
  const openUser = async (id: string) => {
    setUserBusy(true); setDeleteConfirm("");
    try { const r = await api.get<{ user: UserDetail }>(`/monitor/users/${id}`); setSelectedUser(r.user); }
    catch { toast.show("User profile unavailable right now.", "error"); }
    finally { setUserBusy(false); }
  };
  const userAction = async (label: string, run: () => Promise<unknown>, refresh = true) => {
    if (!selectedUser) return;
    setUserBusy(true);
    try { await run(); toast.show(label, "success"); if (refresh) await openUser(selectedUser.id); void loadUsers(userQuery.trim()); }
    catch (e) { toast.show(e instanceof Error && e.message ? e.message : "That did not work. Try again.", "error"); }
    finally { setUserBusy(false); }
  };
  const loadSettings = useCallback(async () => {
    try {
      const r = await api.get<{ settings: SysSettings; available: boolean; maintenance_active: boolean; audit: typeof audit }>("/monitor/settings");
      setSys(r.settings); setSysAvailable(r.available); setSysActive(r.maintenance_active); setAudit(r.audit);
    } catch { setSys(null); setSysAvailable(false); }
  }, []);
  useEffect(() => { if (page === "settings") void loadSettings(); }, [page, loadSettings]);
  const saveSettings = async () => {
    if (!sys) return;
    if (sys.maintenance_enabled && !sysActive && !confirmDown) { setConfirmDown(true); return; }
    setSysSaving(true);
    try {
      const r = await api.put<{ settings: SysSettings; maintenance_active: boolean }>("/monitor/settings", {
        maintenance_enabled: sys.maintenance_enabled,
        maintenance_message: sys.maintenance_message,
        maintenance_starts_at: sys.maintenance_starts_at,
        maintenance_ends_at: sys.maintenance_ends_at,
        quizy_enabled: sys.quizy_enabled,
        ai_enabled: sys.ai_enabled,
        submissions_enabled: sys.submissions_enabled,
        announcement_enabled: sys.announcement_enabled,
        announcement_text: sys.announcement_text,
      });
      setSys(r.settings); setSysActive(r.maintenance_active); setConfirmDown(false);
      toast.show("Settings saved");
      void loadSettings();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Settings could not save.");
    } finally { setSysSaving(false); }
  };
  const ownerPages = ["workspaces","submissions","quizzes","alerts","audit","backup"];
  const loadOwnerPage = useCallback(async (target: string, q = "") => {
    if (!ownerPages.includes(target)) return;
    setOwnerLoading(true);
    try {
      const r = await api.get<any>(`/monitor/${target}${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      setOwnerData(r);
    } catch { setOwnerData(null); }
    finally { setOwnerLoading(false); }
  }, []);
  useEffect(() => { if (page && ownerPages.includes(page)) { setOwnerQuery(""); void loadOwnerPage(page); } }, [page, loadOwnerPage, data?.generated_at]);
  const ownerAction = async (label: string, run: () => Promise<unknown>) => {
    try { await run(); toast.show(label); if (page) void loadOwnerPage(page, ownerQuery.trim()); }
    catch (e) { toast.show(e instanceof Error && e.message ? e.message : "That did not work. Try again."); }
  };
  const searchErrors = async () => {
    try { const r = await api.get<{errors: ErrorRow[] | null}>(`/monitor/errors?q=${encodeURIComponent(errQuery)}`); setErrResults(r.errors); }
    catch { setErrResults(null); }
  };
  const exportReport = async () => {
    try { await api.download("/monitor/export", "submitiv-report.csv"); }
    catch { toast.show("Export could not finish. Try again."); }
  };
  const addNote = async () => {
    if (!noteBody.trim()) return;
    try {
      const r = await api.post<{note: {id:string;author_email:string;body:string;created_at:string}}>("/monitor/notes", { body: noteBody.trim() });
      setNotes((prev) => [r.note, ...(prev ?? [])]); setNoteBody(""); toast.show("Note saved");
    } catch (err) { toast.show(err instanceof Error ? err.message : "Note could not save."); }
  };
  useEffect(() => { void loadSeries(period); }, [loadSeries, period]);

  useEffect(() => {
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, [page]);

  const refresh = () => {
    void load();
    void loadSeries(period);
  };

  const goTo = (id: SectionId) => {
    setDrawerOpen(false);
    navigate(monitorPathForPage(id));
  };

  const resolveError = async (id: string) => {
    try {
      await api.patch(`/monitor/errors/${id}/resolve`, {});
      toast.show("Error marked resolved");
      void load();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not resolve. Try again.");
    }
  };

  const grantRole = async () => {
    if (!newEmail.trim()) return;
    try {
      await api.put("/monitor/roles", { email: newEmail.trim(), role: newRole });
      setNewEmail("");
      toast.show("Monitor access saved");
      void load();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not save access. Try again.");
    }
  };

  const removeRole = async (email: string) => {
    try {
      await api.delete(`/monitor/roles/${encodeURIComponent(email)}`);
      toast.show("Monitor access removed");
      void load();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not remove access. Try again.");
    }
  };

  const periodTotals = useMemo(() => {
    const total = (key: keyof Omit<SeriesPoint, "date">) => {
      if (!series || series.unavailable[key]) return null;
      return series.series.reduce((sum, point) => sum + (point[key] ?? 0), 0);
    };
    const peak = series?.series.reduce<SeriesPoint | null>((best, point) => {
      if (point.submissions === null) return best;
      return !best || point.submissions > (best.submissions ?? -1) ? point : best;
    }, null) ?? null;
    return {
      submissions: total("submissions"),
      quizzes: total("quizzes"),
      errors: total("errors"),
      peak,
    };
  }, [series]);

  const allHealthy = data
    ? [data.health.frontend.status, data.health.backend.status, data.health.database.status]
        .every((status) => status === "up")
    : false;

  if (page === null) return <Navigate to="/monitor" replace />;

  const visibleNav = NAV.filter((item) => !item.ownerOnly || data?.role === "owner");

  const navButton = (item: (typeof NAV)[number], layoutId: string) => {
    const Icon = item.icon;
    const selected = page === item.id;
    return (
      <Link
        key={item.id}
        to={monitorPathForPage(item.id)}
        onClick={() => setDrawerOpen(false)}
        aria-current={selected ? "page" : undefined}
        className="relative flex min-h-[44px] w-full items-center gap-3 rounded-control px-3 text-sm font-medium"
      >
        {selected && (
          <motion.span
            layoutId={layoutId}
            className="absolute inset-0 rounded-control bg-ink-900"
            transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
        <span className={`relative flex items-center gap-3 ${selected ? "text-white" : "text-ink-600"}`}>
          <Icon size={18} aria-hidden="true" />
          <span>{item.label}</span>
        </span>
        {selected && <span className="relative ml-auto h-1.5 w-1.5 rounded-full bg-primary-500" aria-hidden="true" />}
      </Link>
    );
  };

  const sideNav = (layoutId: string) => (
    <>
      <div className="px-3">
        <Wordmark className="text-xl" />
        <div className="mt-5 flex items-center gap-2">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-400">System monitor</p>
          {data && <Badge tone="info">{data.role}</Badge>}
        </div>
        <p className="mt-2 text-sm leading-5 text-ink-600">
          Health, usage and errors in one quiet place.
        </p>
      </div>

      <nav aria-label="Monitor pages" className="mt-7 flex flex-col gap-1">
        {visibleNav.map((item) => navButton(item, layoutId))}
      </nav>

      <div className="mt-auto space-y-3 pt-6">
        <div className="rounded-card bg-stone-50 p-4">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${allHealthy ? "bg-success-500" : "bg-primary-600"}`} aria-hidden="true" />
            <p className="text-sm font-medium text-ink-900">
              {data ? (allHealthy ? "All systems normal" : "Needs attention") : "Checking systems"}
            </p>
          </div>
          <p className="mt-1.5 text-xs leading-5 text-ink-400">
            {data ? `Updated ${when(data.generated_at)}` : "Live status appears after loading."}
          </p>
        </div>
        <Link to="/dashboard" className="flex min-h-[44px] items-center gap-2 rounded-control px-3 text-sm font-medium text-ink-600 transition-colors hover:bg-stone-50 hover:text-ink-900">
          <ArrowLeft size={16} aria-hidden="true" /> Back to dashboard
        </Link>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#F2F2F7] text-ink-900">
      <a href="#monitor-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-control focus:bg-primary-700 focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>

      <div className="mx-auto flex min-h-screen w-full max-w-[1440px]">
        {/* Side navigation — PC */}
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto border-r border-stone-200/80 bg-white/85 px-4 py-6 backdrop-blur-xl lg:flex xl:w-72">
          {sideNav("monitor-side-active")}
        </aside>

        {/* Side navigation — mobile drawer */}
        <AnimatePresence>
          {drawerOpen && (
            <>
              <motion.button
                type="button"
                aria-label="Close navigation"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.2 }}
                className="fixed inset-0 z-40 bg-ink-900/40 backdrop-blur-sm lg:hidden"
                onClick={() => setDrawerOpen(false)}
              />
              <motion.aside
                role="dialog" aria-modal="true" aria-label="Monitor navigation"
                initial={reduceMotion ? false : { x: "-100%" }}
                animate={{ x: 0 }} exit={reduceMotion ? undefined : { x: "-100%" }}
                transition={{ duration: reduceMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
                className="fixed inset-y-0 left-0 z-50 flex w-[85vw] max-w-xs flex-col overflow-y-auto bg-white px-4 py-6 shadow-xl lg:hidden"
                style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
              >
                <button type="button" aria-label="Close navigation" onClick={() => setDrawerOpen(false)}
                  className="absolute right-3 top-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-stone-50 text-ink-700">
                  <X size={17} aria-hidden="true" />
                </button>
                {sideNav("monitor-drawer-active")}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <div className="min-w-0 flex-1">
          {/* Mobile top bar: hamburger opens the side nav, no bottom nav */}
          <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/85 px-4 py-3 backdrop-blur-xl lg:hidden">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open navigation"
                aria-expanded={drawerOpen}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-stone-50 text-ink-700">
                <Menu size={18} aria-hidden="true" />
              </button>
              <Wordmark className="text-lg" />
              {data && <Badge tone="neutral">{data.role}</Badge>}
              <button type="button" onClick={() => setCmdOpen(true)} aria-label="Search pages"
                className="ml-auto flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-stone-50 text-ink-700">
                <Search size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={refresh}
                disabled={loading || seriesLoading}
                aria-label="Refresh"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-stone-50 text-ink-700 disabled:opacity-50"
              >
                <RefreshCw size={17} aria-hidden="true" className={loading || seriesLoading ? "animate-spin" : ""} />
              </button>
            </div>
          </header>

          <main id="monitor-main" className="mx-auto w-full max-w-6xl px-4 pb-12 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pt-10 xl:px-10">
            {page !== "overview" && (
              <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary-700">Submitiv operations</p>
                  <h1 className="mt-2 font-display text-4xl font-medium leading-tight tracking-tight text-ink-900 sm:text-5xl">
                    {PAGE_HEADINGS[page].title}
                  </h1>
                  <p className="mt-2 max-w-xl text-sm leading-6 text-ink-600 sm:text-base">
                    {PAGE_HEADINGS[page].help}
                    {data ? ` Updated ${when(data.generated_at)}.` : ""}
                  </p>
                </div>
                <div className="hidden items-center gap-2 lg:flex">
                  <button type="button" onClick={() => setCmdOpen(true)} className="flex min-h-[44px] items-center gap-2 rounded-full border border-stone-200 bg-white px-4 text-sm text-ink-400">
                    <Search size={15} aria-hidden="true" /> Search <span className="rounded bg-stone-100 px-1.5 text-[11px]">⌘K</span>
                  </button>
                  <Button variant="outline" size="sm" onClick={refresh} disabled={loading || seriesLoading}>
                    <RefreshCw size={16} aria-hidden="true" className={loading || seriesLoading ? "animate-spin" : ""} />
                    Refresh
                  </Button>
                </div>
              </div>
            )}
            {page === "overview" && (
            <AnimatedSection id="overview">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary-700">Submitiv operations</p>
                  <h1 className="mt-2 font-display text-4xl font-medium leading-tight tracking-tight text-ink-900 sm:text-5xl">
                    At a glance.
                  </h1>
                  <p className="mt-2 max-w-xl text-sm leading-6 text-ink-600 sm:text-base">
                    Is Submitiv working, and are people using it?
                    {data ? ` Updated ${when(data.generated_at)}.` : ""}
                  </p>
                </div>
                <div className="hidden items-center gap-2 lg:flex">
                  <button type="button" onClick={() => setCmdOpen(true)} className="flex min-h-[44px] items-center gap-2 rounded-full border border-stone-200 bg-white px-4 text-sm text-ink-400">
                    <Search size={15} aria-hidden="true" /> Search <span className="rounded bg-stone-100 px-1.5 text-[11px]">⌘K</span>
                  </button>
                  <Link to="/dashboard" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control px-3 text-sm font-medium text-ink-600 hover:bg-white hover:text-ink-900">
                    <ArrowLeft size={16} aria-hidden="true" /> Dashboard
                  </Link>
                  <Button variant="outline" size="sm" onClick={refresh} disabled={loading || seriesLoading}>
                    <RefreshCw size={16} aria-hidden="true" className={loading || seriesLoading ? "animate-spin" : ""} />
                    Refresh
                  </Button>
                </div>
              </div>

              <AnimatePresence initial={false}>
                {error && (
                  <motion.div
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.28 }}
                  >
                    <Card elevation="flat" className="mt-6 rounded-panel p-5 sm:p-6">
                      <p className="font-medium text-ink-900">This page is not available</p>
                      <p className="mt-1 text-sm text-ink-600">{error}</p>
                      <Button className="mt-4" onClick={refresh}>Try again</Button>
                    </Card>
                  </motion.div>
                )}
              </AnimatePresence>

              {loading && !data ? (
                <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="Loading monitor">
                  <Skeleton className="h-44 rounded-panel" />
                  <Skeleton className="h-44 rounded-panel" />
                  <Skeleton className="h-44 rounded-panel" />
                </div>
              ) : data ? (
                <>
                  <div className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
                    {[
                      { label: "Submissions today", value: num(data.today.submissions), detail: `${num(data.totals.submissions)} all time`, change: data.change_percent?.submissions, sparkKey: "submissions" as const, invert: false },
                      { label: "Quizzes today", value: num(data.today.quizzes_created), detail: `${num(data.totals.quizzes)} all time`, change: data.change_percent?.quizzes_created, sparkKey: "quizzes" as const, invert: false },
                      { label: "Quiz attempts", value: num(data.today.quiz_attempts), detail: "Started today", change: data.change_percent?.quiz_attempts, sparkKey: "attempts" as const, invert: false },
                      { label: "Server errors", value: num(data.today.server_errors), detail: "Recorded today", change: data.change_percent?.server_errors, sparkKey: "errors" as const, invert: true },
                    ].map((item, index) => (
                      <motion.div
                        key={item.label}
                        initial={reduceMotion ? false : { opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: reduceMotion ? 0 : 0.36, delay: reduceMotion ? 0 : index * 0.05, ease: [0.16, 1, 0.3, 1] }}
                      >
                        <Card elevation="flat" className="h-full rounded-panel p-5">
                          <div className="flex items-start justify-between gap-2">
                            <Stat label={item.label} value={item.value} detail={item.detail} />
                            <ChangeChip value={item.change} invert={item.invert} />
                          </div>
                          <Sparkline values={(spark?.series ?? []).map((pt) => pt[item.sparkKey])} />
                        </Card>
                      </motion.div>
                    ))}
                  </div>
                  <p className="mt-3 px-1 text-xs leading-5 text-ink-400">
                    Today starts at midnight in Nigeria. All time: {num(data.totals.users)} users · {num(data.totals.workspaces)} workspaces · {num(data.totals.forms)} forms · {num(data.totals.files)} files.
                  </p>
                </>
              ) : null}
            </AnimatedSection>
            )}

            {page !== "overview" && !data && (
              loading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="Loading">
                  <Skeleton className="h-44 rounded-panel" />
                  <Skeleton className="h-44 rounded-panel" />
                  <Skeleton className="h-44 rounded-panel" />
                </div>
              ) : (
                <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                  <p className="font-medium text-ink-900">This page is not available</p>
                  <p className="mt-1 text-sm text-ink-600">This page is not available.</p>
                  <Button className="mt-4" onClick={refresh}>Try again</Button>
                </Card>
              )
            )}

            {data && (
              <div className="mt-5 space-y-5">
                {page === "overview" && (
<AnimatedSection id="analytics">
                  <Card elevation="flat" className="overflow-hidden rounded-panel p-5 sm:p-6">
                    <SectionHeading
                      icon={BarChart3}
                      title="Daily counts"
                      help={`Real daily counts · ${series?.timezone.replace("_", " ") ?? "Africa Lagos"} time`}
                      action={(
                        <div className="flex rounded-full bg-stone-100 p-1" role="group" aria-label="Analytics period">
                          {([7, 30] as Period[]).map((days) => (
                            <button
                              key={days}
                              type="button"
                              onClick={() => setPeriod(days)}
                              aria-pressed={period === days}
                              className={`relative min-h-[40px] min-w-[56px] rounded-full px-3 text-sm font-medium ${period === days ? "text-white" : "text-ink-600"}`}
                            >
                              {period === days && (
                                <motion.span layoutId="monitor-period" className="absolute inset-0 rounded-full bg-ink-900"
                                  transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }} />
                              )}
                              <span className="relative">{days} days</span>
                            </button>
                          ))}
                        </div>
                      )}
                    />

                    <div className="mb-5 grid grid-cols-3 divide-x divide-stone-100 rounded-card bg-stone-50 px-4 py-4 sm:px-5">
                      <div className="pr-3">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-ink-600"><span className="h-2 w-2 rounded-full bg-primary-600" />Submissions</p>
                        <p className="mt-1 text-xl font-medium text-ink-900 tabular-nums sm:text-2xl">{num(periodTotals.submissions)}</p>
                      </div>
                      <div className="px-3">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-ink-600"><span className="h-2 w-2 rounded-full bg-ink-900" />Quizzes</p>
                        <p className="mt-1 text-xl font-medium text-ink-900 tabular-nums sm:text-2xl">{num(periodTotals.quizzes)}</p>
                      </div>
                      <div className="pl-3">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-ink-600"><span className="h-2 w-2 rounded-full bg-primary-300" />Errors</p>
                        <p className="mt-1 text-xl font-medium text-ink-900 tabular-nums sm:text-2xl">{num(periodTotals.errors)}</p>
                      </div>
                    </div>

                    {seriesError ? (
                      <div className="py-12 text-center">
                        <p className="text-sm text-ink-600">Analytics could not load. No chart is shown rather than a wrong one.</p>
                        <Button className="mt-4" variant="outline" onClick={() => void loadSeries(period)}>Try again</Button>
                      </div>
                    ) : seriesLoading && !series ? (
                      <Skeleton className="h-[300px] rounded-card" />
                    ) : series ? (
                      <>
                        <div
                          role="img"
                          aria-label={`Last ${period} days: ${num(periodTotals.submissions)} submissions, ${num(periodTotals.quizzes)} quizzes created, ${num(periodTotals.errors)} errors.`}
                          className={seriesLoading ? "opacity-60 transition-opacity" : "transition-opacity"}
                        >
                          <ResponsiveContainer width="100%" height={310}>
                            <ComposedChart data={series.series} margin={{ top: 10, right: 6, bottom: 0, left: -12 }}>
                              <defs>
                                <linearGradient id="monitor-submissions" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="#DC2626" stopOpacity={0.24} />
                                  <stop offset="100%" stopColor="#DC2626" stopOpacity={0.02} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid stroke="#E7E5E4" strokeDasharray="3 5" vertical={false} />
                              <XAxis dataKey="date" tickFormatter={dayLabel} tick={{ fontSize: 11, fill: "#7A6A6E" }}
                                axisLine={{ stroke: "#E7E5E4" }} tickLine={false} minTickGap={period === 30 ? 34 : 18} />
                              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#7A6A6E" }}
                                axisLine={false} tickLine={false} width={42} />
                              <Tooltip content={<ChartTooltip />} cursor={{ stroke: "#DC2626", strokeOpacity: 0.25 }} />
                              <Bar dataKey="errors" fill="#FCA5A5" radius={[4, 4, 0, 0]} barSize={period === 30 ? 7 : 14}
                                isAnimationActive={!reduceMotion} animationDuration={650} />
                              <Area type="monotone" dataKey="submissions" stroke="#DC2626" strokeWidth={2.5}
                                fill="url(#monitor-submissions)" activeDot={{ r: 4, fill: "#DC2626", stroke: "#FFFFFF", strokeWidth: 2 }}
                                isAnimationActive={!reduceMotion} animationDuration={750} />
                              <Line type="monotone" dataKey="quizzes" stroke="#1A0508" strokeWidth={2}
                                dot={false} activeDot={{ r: 4, fill: "#1A0508", stroke: "#FFFFFF", strokeWidth: 2 }}
                                isAnimationActive={!reduceMotion} animationDuration={750} />
                            </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-400">
                          <p>
                            {periodTotals.peak && (periodTotals.peak.submissions ?? 0) > 0
                              ? `Peak submissions: ${periodTotals.peak.submissions} on ${fullDayLabel(periodTotals.peak.date)}.`
                              : "No submissions in this period yet."}
                          </p>
                          {(series.unavailable.submissions || series.unavailable.quizzes || series.unavailable.errors) && (
                            <p>Some sources are unavailable and are not drawn as zero.</p>
                          )}
                        </div>
                      </>
                    ) : null}
                  </Card>
                </AnimatedSection>
)}

                {page === "health" && (
<AnimatedSection id="health">
                  <div className="mb-4 flex items-end justify-between gap-3 px-1">
                    <div>
                      <h2 className="text-xl font-medium tracking-tight text-ink-900">Current checks</h2>
                      <p className="mt-1 text-sm text-ink-600">Checked when this page loads or refreshes.</p>
                    </div>
                    <Badge tone={allHealthy ? "success" : "danger"}>{allHealthy ? "All normal" : "Attention"}</Badge>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <Card elevation="flat" className="flex items-center gap-4 rounded-panel p-5 sm:p-6">
                      <HealthRing score={data.health_score ?? 0} />
                      <div>
                        <p className="text-sm font-medium text-ink-600">Health score</p>
                        <p className="mt-1 text-sm leading-5 text-ink-900">{allHealthy ? "Everything is answering." : "Something needs attention."}</p>
                        <p className="mt-1 text-xs text-ink-400">Current checks, not history.</p>
                      </div>
                    </Card>
                    <HealthCard icon={Globe} label="Frontend" status={data.health.frontend.status}
                      value={data.health.frontend.ms === null ? "Unavailable" : `${data.health.frontend.ms} ms`}
                      detail={data.health.frontend.url ?? "URL unavailable"} />
                    <HealthCard icon={Server} label="Backend" status={data.health.backend.status}
                      value={uptime(data.health.backend.uptime_seconds)}
                      detail="Uptime since last restart" />
                    <HealthCard icon={Database} label="Database" status={data.health.database.status}
                      value={data.health.database.ms === null ? "Unavailable" : `${data.health.database.ms} ms`}
                      detail={data.health.database.ms === null ? "No answer from database" : "Response time"} />
                  </div>
                </AnimatedSection>
)}

                  {page === "errors" && (
<AnimatedSection id="errors">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={AlertTriangle} title="Recent failures" help="Last server and AI failures, newest first." />
                      <div className="mb-4 flex flex-wrap gap-2">
                        <input value={errQuery} onChange={(e) => setErrQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void searchErrors(); }}
                          placeholder="Search errors" aria-label="Search errors"
                          className="min-h-[44px] min-w-0 flex-1 basis-40 rounded-control border border-stone-200 px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600" />
                        <Button variant="outline" size="sm" onClick={() => void searchErrors()}><Search size={15} aria-hidden="true" /> Search</Button>
                        <Button variant="outline" size="sm" onClick={() => void exportReport()}><Download size={15} aria-hidden="true" /> Export</Button>
                      </div>
                      <EventList rows={errResults ?? data.errors.recent} empty="No errors recorded. Good."
                        canResolve={data.role !== "support"} onResolve={resolveError} />
                    </Card>
                  </AnimatedSection>
)}

                  {page === "security" && (
<AnimatedSection id="security">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={ShieldCheck} title="Today" help="Failed logins and rate-limit blocks today." />
                      <div className="mb-4 grid grid-cols-2 gap-4 rounded-card bg-stone-50 p-4">
                        <Stat label="Failed logins" value={num(data.security.failed_logins_today)} />
                        <Stat label="Rate limits" value={num(data.security.rate_limits_today)} />
                      </div>
                      <EventList rows={data.security.recent} empty="No security events recorded." />
                    </Card>
                  </AnimatedSection>
)}

                  {page === "usage" && (
<AnimatedSection id="usage">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Coins} title="Cost and usage" help="Usage counts that drive the bills." />
                      <div className="grid grid-cols-2 gap-x-4 gap-y-5">
                        <Stat label="AI generations today" value={num(data.cost.ai_generations_today)} />
                        <Stat label="AI generations all time" value={num(data.cost.ai_generations_total)} />
                        <Stat label="AI failures today" value={num(data.cost.ai_failures_today)} />
                        <Stat label="File storage used" value={data.cost.storage_label ?? "Unavailable"} />
                      </div>
                      <p className="mt-5 border-t border-stone-100 pt-4 text-xs leading-5 text-ink-400">{data.cost.note}</p>
                    </Card>
                  </AnimatedSection>
)}

                  {page === "system" && (
<AnimatedSection id="system">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Gauge} title="Backend process" help="This backend process since its last restart." />
                      <div className="divide-y divide-stone-100 text-sm">
                        {[
                          ["Deploy version", data.system.deploy_version],
                          ["Uptime", uptime(data.system.uptime_seconds)],
                          ["Requests served", data.system.requests.toLocaleString()],
                          ["Server errors", data.system.server_errors.toLocaleString()],
                          ["Error rate", data.system.error_rate_percent === null ? "Unavailable" : `${data.system.error_rate_percent}%`],
                          ["Average response", data.system.avg_response_ms === null ? "Unavailable" : `${data.system.avg_response_ms} ms`],
                          ["Slow response (p95)", data.system.p95_response_ms === null ? "Unavailable" : `${data.system.p95_response_ms} ms`],
                          ["Node", data.system.node],
                        ].map(([label, value]) => (
                          <div key={label} className="flex items-center justify-between gap-4 py-2.5">
                            <span className="text-ink-600">{label}</span>
                            <span className="truncate font-medium text-ink-900 tabular-nums">{value}</span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  </AnimatedSection>
)}

                {page === "users" && (
                <AnimatedSection id="users">
                  <div className="mb-5 grid grid-cols-3 gap-3 sm:gap-4">
                    {[
                      { label: "Total users", value: num(usersData?.total) },
                      { label: "New today", value: num(usersData?.new_today) },
                      { label: "New in 7 days", value: num(usersData?.new_7d) },
                    ].map((item) => (
                      <Card key={item.label} elevation="flat" className="rounded-panel p-4 sm:p-5">
                        <Stat label={item.label} value={item.value} />
                      </Card>
                    ))}
                  </div>
                  <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                    <SectionHeading icon={Users} title="Recent users" help="Name, email, joined date and workspace count. No passwords, ever." />
                    <div className="mb-4 flex flex-wrap gap-2">
                      <input value={userQuery} onChange={(e) => setUserQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") void loadUsers(userQuery.trim()); }}
                        placeholder="Search name or email" aria-label="Search users"
                        className="min-h-[44px] min-w-0 flex-1 rounded-control border border-stone-200 px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600" />
                      <Button variant="outline" size="sm" onClick={() => void loadUsers(userQuery.trim())}>
                        <Search size={15} aria-hidden="true" /> Search
                      </Button>
                    </div>
                    {usersLoading && !usersData ? <Skeleton className="h-44 rounded-card" />
                    : !usersData || usersData.users === null ? <p className="py-4 text-sm text-ink-600">Users unavailable right now.</p>
                    : usersData.users.length === 0 ? <p className="py-4 text-sm text-ink-600">No users found.</p>
                    : <div className="divide-y divide-stone-100">{usersData.users.map((u) => (
                        <button key={u.id} type="button" onClick={() => void openUser(u.id)} className="flex min-h-[56px] w-full items-center gap-3 py-2.5 text-left">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-medium text-ink-600" aria-hidden="true">
                            {(u.full_name ?? u.email).slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink-900">{u.full_name ?? u.email}</p>
                            <p className="truncate text-xs text-ink-400">{u.email}</p>
                            <p className="text-xs text-ink-400">Joined {when(u.created_at)} · {u.workspaces === null ? "workspaces unavailable" : `${u.workspaces} workspace${u.workspaces === 1 ? "" : "s"}`}{u.disabled ? " · Disabled" : ""}{u.anonymized ? " · Deleted" : ""}</p>
                          </div>
                          <span className="text-xs font-medium text-primary-600">View</span>
                        </button>))}</div>}
                  </Card>
                  {selectedUser && (
                  <Card elevation="flat" className="mt-4 rounded-panel p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-base font-medium text-ink-900">{selectedUser.full_name ?? selectedUser.email}</p>
                        <p className="truncate text-sm text-ink-400">{selectedUser.email}</p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => setSelectedUser(null)}>Close</Button>
                    </div>
                    <div className="mt-4 divide-y divide-stone-100 text-sm">
                      {[
                        ["Joined", when(selectedUser.created_at)],
                        ["Last login", selectedUser.firebase?.lastSignInAt ? when(selectedUser.firebase.lastSignInAt) : "Unavailable"],
                        ["Email verified", selectedUser.firebase ? (selectedUser.firebase.emailVerified ? "Yes" : "No") : "Unavailable"],
                        ["Account", selectedUser.anonymized ? "Deleted" : (selectedUser.disabled || selectedUser.firebase?.disabled) ? "Disabled" : "Active"],
                        ["Sign-in", selectedUser.firebase?.providers?.join(", ") || "Unavailable"],
                        ["Monitor role", selectedUser.monitor_role ?? "None"],
                      ].map(([k, v]) => (
                        <div key={k} className="flex min-h-[44px] items-center justify-between gap-4 py-2">
                          <span className="text-ink-400">{k}</span><span className="truncate font-medium text-ink-900">{v}</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-5 text-sm font-medium text-ink-900">Workspaces</p>
                    {selectedUser.workspaces.length === 0 ? <p className="py-2 text-sm text-ink-600">No workspaces.</p>
                    : <div className="divide-y divide-stone-100">{selectedUser.workspaces.map((w) => (
                      <div key={w.id} className="flex flex-wrap items-center gap-2 py-2.5">
                        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink-900">{w.name}</p>
                        <p className="text-xs capitalize text-ink-400">{w.role}</p></div>
                        {data.role !== "support" && !w.is_workspace_owner && (<>
                          <select aria-label={`Role in ${w.name}`} value={w.role} disabled={userBusy}
                            onChange={(e) => void userAction("Workspace role changed.", () => api.put(`/monitor/users/${selectedUser.id}/workspaces/${w.id}/role`, { role: e.target.value }))}
                            className="min-h-[44px] rounded-control border border-stone-200 px-2 text-sm">
                            <option value="member">Member</option><option value="admin">Admin</option>
                          </select>
                          <Button variant="outline" size="sm" disabled={userBusy}
                            onClick={() => void userAction("Removed from workspace.", () => api.delete(`/monitor/users/${selectedUser.id}/workspaces/${w.id}`))}>Remove</Button>
                        </>)}
                      </div>))}</div>}
                    {data.role === "support" ? (
                      <p className="mt-5 text-sm text-ink-600">Support can view only. Actions need admin or owner.</p>
                    ) : (
                      <div className="mt-5 flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" disabled={userBusy}
                          onClick={() => void userAction("Password reset email sent.", () => api.post(`/monitor/users/${selectedUser.id}/password-reset`, {}), false)}>Send password reset</Button>
                        <Button variant="outline" size="sm" disabled={userBusy}
                          onClick={() => void userAction("Email verified.", () => api.post(`/monitor/users/${selectedUser.id}/verify-email`, {}))}>Verify email</Button>
                        {data.role === "owner" && (<>
                          <Button variant="outline" size="sm" disabled={userBusy}
                            onClick={() => void userAction(selectedUser.disabled ? "Account enabled." : "Account disabled.", () => api.post(`/monitor/users/${selectedUser.id}/${selectedUser.disabled ? "enable" : "disable"}`, {}))}>
                            {selectedUser.disabled ? "Enable account" : "Disable account"}</Button>
                          <select aria-label="Monitor role" value={selectedUser.monitor_role ?? "none"} disabled={userBusy}
                            onChange={(e) => void userAction("Monitor role changed.", () => api.put(`/monitor/users/${selectedUser.id}/monitor-role`, { role: e.target.value }))}
                            className="min-h-[44px] rounded-control border border-stone-200 px-2 text-sm">
                            <option value="none">No monitor role</option><option value="support">Support</option>
                            <option value="admin">Admin</option><option value="owner">Owner</option>
                          </select>
                        </>)}
                      </div>
                    )}
                    {data.role === "owner" && !selectedUser.anonymized && (
                      <div className="mt-6 border-t border-stone-100 pt-5">
                        <p className="text-sm font-medium text-ink-900">Delete account</p>
                        <p className="mt-1 text-sm text-ink-600">Login is deleted and personal details are anonymized. Type the user email to confirm.</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={selectedUser.email}
                            aria-label="Type user email to confirm delete"
                            className="min-h-[44px] min-w-0 flex-1 rounded-control border border-stone-200 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600" />
                          <Button variant="outline" size="sm" disabled={userBusy || deleteConfirm.trim().toLowerCase() !== selectedUser.email.toLowerCase()}
                            onClick={() => void userAction("Account deleted and anonymized.", async () => {
                              await api.delete(`/monitor/users/${selectedUser.id}`, { confirm_email: deleteConfirm.trim() });
                              setSelectedUser(null);
                            }, false)}>
                            <Trash2 size={15} aria-hidden="true" /> Delete
                          </Button>
                        </div>
                      </div>
                    )}
                  </Card>
                  )}
                </AnimatedSection>
                )}

                {page === "overview" && (
<AnimatedSection id="activity">
                  <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                    <SectionHeading icon={Activity} title="Live activity" help="Newest real events across Submitiv." />
                    {activity === null ? <p className="py-4 text-sm text-ink-600">Unavailable right now.</p>
                    : activity.length === 0 ? <p className="py-4 text-sm text-ink-600">Nothing yet. New activity will show here.</p>
                    : <div className="divide-y divide-stone-100">{activity.map((item, i) => (
                        <div key={`${item.at}-${i}`} className="flex items-center gap-3 py-3">
                          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                            <span className="absolute h-full w-full rounded-full bg-primary-600 opacity-40 motion-safe:animate-ping" />
                            <span className="relative h-2 w-2 rounded-full bg-primary-600" />
                          </span>
                          <p className="min-w-0 flex-1 truncate text-sm text-ink-900">{item.label}</p>
                          <p className="shrink-0 text-xs text-ink-400">{when(item.at)}</p>
                        </div>))}</div>}
                  </Card>
                </AnimatedSection>
)}

                {["workspaces","submissions","quizzes","alerts","audit","backup"].includes(page) && (
                <AnimatedSection id={page}>
                  {ownerLoading && !ownerData ? <Skeleton className="h-64 rounded-panel" />
                  : !ownerData ? <Card elevation="flat" className="rounded-panel p-5 sm:p-6"><p className="text-sm text-ink-600">Unavailable right now. Refresh, or apply the Monitor pages database update.</p></Card>
                  : (<>
                  {page !== "alerts" && page !== "backup" && (
                    <div className="mb-4 flex flex-wrap gap-2">
                      <input value={ownerQuery} onChange={(e) => setOwnerQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") void loadOwnerPage(page, ownerQuery.trim()); }}
                        placeholder={`Search ${page}`} aria-label={`Search ${page}`}
                        className="min-h-[44px] min-w-0 flex-1 rounded-control border border-stone-200 bg-white px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600" />
                      <Button variant="outline" size="sm" onClick={() => void loadOwnerPage(page, ownerQuery.trim())}><Search size={15} aria-hidden="true" /> Search</Button>
                      {page === "audit" && <Button variant="outline" size="sm" onClick={() => void api.download("/monitor/audit/export", "submitiv-audit.csv").catch(() => toast.show("Export could not finish."))}><Download size={15} aria-hidden="true" /> Export</Button>}
                    </div>
                  )}

                  {page === "workspaces" && (<>
                    <div className="mb-4 grid grid-cols-3 gap-3 sm:gap-4">
                      {[["Total workspaces", num(ownerData.total)],["New today", num(ownerData.new_today)],["Storage", ownerData.storage_label ?? "Unavailable"]].map(([label,value]) => (
                        <Card key={label} elevation="flat" className="rounded-panel p-4 sm:p-5"><Stat label={label} value={String(value)} /></Card>))}
                    </div>
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Building2} title="All workspaces" help="Owner, members, forms, submissions and storage." />
                      {ownerData.workspaces === null ? <p className="py-4 text-sm text-ink-600">Workspaces unavailable right now.</p>
                      : ownerData.workspaces.length === 0 ? <p className="py-4 text-sm text-ink-600">No workspaces found.</p>
                      : <div className="divide-y divide-stone-100">{ownerData.workspaces.map((w:any) => (
                        <div key={w.id} className="flex flex-wrap items-center gap-3 py-3.5">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-medium text-ink-600">{String(w.name).slice(0,1).toUpperCase()}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink-900">{w.name} {w.archived && <Badge tone="danger">Archived</Badge>}</p>
                            <p className="truncate text-xs text-ink-400">{w.owner_email ?? "Owner unavailable"} · {w.slug} · {w.plan}</p>
                            <p className="text-xs text-ink-400">{num(w.members)} members · {num(w.forms)} forms · {num(w.submissions)} submissions · {w.storage_label} · {when(w.created_at)}</p>
                          </div>
                          {data.role === "owner" && <Button variant="outline" size="sm" onClick={() => void ownerAction(w.archived ? "Workspace restored." : "Workspace archived.", () => api.post(`/monitor/workspaces/${w.id}/${w.archived ? "restore" : "archive"}`, {}))}>{w.archived ? "Restore" : "Archive"}</Button>}
                        </div>))}</div>}
                    </Card>
                  </>)}

                  {page === "submissions" && (<>
                    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                      {[["Total",num(ownerData.total)],["Today",num(ownerData.new_today)],["Completed",num(ownerData.completed)],["Flagged",num(ownerData.flagged)]].map(([label,value]) => (
                        <Card key={label} elevation="flat" className="rounded-panel p-4 sm:p-5"><Stat label={label} value={String(value)} /></Card>))}
                    </div>
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Inbox} title="All submissions" help="Reference, submitter, form, workspace and review state." />
                      {ownerData.submissions === null ? <p className="py-4 text-sm text-ink-600">Submissions unavailable right now.</p>
                      : ownerData.submissions.length === 0 ? <p className="py-4 text-sm text-ink-600">No submissions found.</p>
                      : <div className="divide-y divide-stone-100">{ownerData.submissions.map((r:any) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-3 py-3.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink-900">{r.reference_number} · {r.submitter_name ?? r.submitter_registration_number ?? "Submitter"}</p>
                            <p className="truncate text-xs text-ink-400">{r.form_title ?? "Form unavailable"} · {r.workspace_name ?? "Workspace unavailable"}</p>
                            <p className="text-xs capitalize text-ink-400">{String(r.review_status ?? r.status).replaceAll("_"," ")} · {when(r.submitted_at)}{r.score !== null && r.score !== undefined ? ` · ${r.score}/${r.max_score}` : ""}</p>
                          </div>
                          {data.role !== "support" && <Button variant="outline" size="sm" onClick={() => void ownerAction(r.status === "flagged" ? "Submission unflagged." : "Submission flagged.", () => api.post(`/monitor/submissions/${r.id}/${r.status === "flagged" ? "unflag" : "flag"}`, {}))}>{r.status === "flagged" ? "Unflag" : "Flag"}</Button>}
                        </div>))}</div>}
                    </Card>
                  </>)}

                  {page === "quizzes" && (<>
                    <div className="mb-4 grid grid-cols-3 gap-3 sm:gap-4">
                      {[["Total quizzes",num(ownerData.total)],["New today",num(ownerData.new_today)],["Attempts today",num(ownerData.attempts_today)]].map(([label,value]) => (
                        <Card key={label} elevation="flat" className="rounded-panel p-4 sm:p-5"><Stat label={label} value={String(value)} /></Card>))}
                    </div>
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={GraduationCap} title="All quizzes" help="Status, workspace, attempts and average score." />
                      {ownerData.quizzes === null ? <p className="py-4 text-sm text-ink-600">Quizzes unavailable right now.</p>
                      : ownerData.quizzes.length === 0 ? <p className="py-4 text-sm text-ink-600">No quizzes found.</p>
                      : <div className="divide-y divide-stone-100">{ownerData.quizzes.map((r:any) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-3 py-3.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink-900">{r.title}</p>
                            <p className="truncate text-xs text-ink-400">{[r.course_code,r.course_title,r.workspace_name].filter(Boolean).join(" · ") || "Workspace unavailable"}</p>
                            <p className="text-xs capitalize text-ink-400">{r.status} · {num(r.attempts)} attempts · average {r.average_percent === null ? "Unavailable" : `${r.average_percent}%`} · {when(r.created_at)}</p>
                          </div>
                          {data.role !== "support" && r.status !== "draft" && <Button variant="outline" size="sm" onClick={() => void ownerAction(r.status === "closed" ? "Quiz reopened." : "Quiz closed.", () => api.post(`/monitor/quizzes/${r.id}/${r.status === "closed" ? "reopen" : "close"}`, {}))}>{r.status === "closed" ? "Reopen" : "Close"}</Button>}
                        </div>))}</div>}
                    </Card>
                  </>)}

                  {page === "alerts" && (
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Bell} title="Active alerts" help="Real counts checked when this page loads." />
                      <div className="divide-y divide-stone-100">{(ownerData.alerts ?? []).map((a:any) => (
                        <div key={a.title} className="flex items-start gap-3 py-3.5">
                          <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${a.level === "critical" ? "bg-primary-600" : a.level === "warning" ? "bg-ink-900" : "bg-success-500"}`} />
                          <div><p className="text-sm font-medium text-ink-900">{a.title}</p><p className="mt-0.5 text-sm text-ink-600">{a.detail}</p></div>
                        </div>))}</div>
                      <div className="mt-5 grid grid-cols-3 gap-4 border-t border-stone-100 pt-5">
                        <Stat label="Unresolved errors" value={num(ownerData.counts?.unresolved_errors)} />
                        <Stat label="Failed logins today" value={num(ownerData.counts?.failed_logins_today)} />
                        <Stat label="Rate limits today" value={num(ownerData.counts?.rate_limits_today)} />
                      </div>
                      {data.role === "owner" ? (
                        <div className="mt-5 border-t border-stone-100 pt-5">
                          <Toggle label="Alert email" help="Send alert email to the owner when checked." checked={!!ownerData.prefs?.alert_email_enabled}
                            onChange={(v) => setOwnerData((prev:any) => ({...prev,prefs:{...prev.prefs,alert_email_enabled:v}}))} />
                          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <TextField label="Error threshold" type="number" value={String(ownerData.prefs?.alert_error_threshold ?? 5)}
                              onChange={(e) => setOwnerData((prev:any) => ({...prev,prefs:{...prev.prefs,alert_error_threshold:Number(e.target.value)}}))} />
                            <TextField label="Failed login threshold" type="number" value={String(ownerData.prefs?.alert_failed_login_threshold ?? 10)}
                              onChange={(e) => setOwnerData((prev:any) => ({...prev,prefs:{...prev.prefs,alert_failed_login_threshold:Number(e.target.value)}}))} />
                          </div>
                          <div className="mt-4 flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => void ownerAction("Alert settings saved.", () => api.put("/monitor/alerts", ownerData.prefs))}>Save alerts</Button>
                            <Button variant="outline" size="sm" onClick={() => void ownerAction("Alert email sent.", () => api.post("/monitor/alerts/test", {}))}>Send test email</Button>
                          </div>
                          {!ownerData.available && <p className="mt-3 text-xs text-ink-400">Database update needed before alert settings can save.</p>}
                        </div>
                      ) : <p className="mt-5 text-sm text-ink-600">Only the owner can change alert settings.</p>}
                    </Card>
                  )}

                  {page === "audit" && (
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={ScrollText} title="Audit log" help="Owner, admin and support actions in this dashboard." />
                      {ownerData.audit === null ? <p className="py-4 text-sm text-ink-600">Audit unavailable. Apply the database update, then refresh.</p>
                      : ownerData.audit.length === 0 ? <p className="py-4 text-sm text-ink-600">No audit records found.</p>
                      : <div className="divide-y divide-stone-100">{ownerData.audit.map((r:any) => (
                        <div key={r.id} className="py-3.5">
                          <p className="text-sm font-medium capitalize text-ink-900">{String(r.action).replaceAll("_"," ")}</p>
                          <p className="mt-0.5 truncate text-xs text-ink-400">{r.actor_email} · {when(r.created_at)}</p>
                          {r.detail && Object.keys(r.detail).length > 0 && <p className="mt-1 break-words text-xs text-ink-600">{JSON.stringify(r.detail)}</p>}
                        </div>))}</div>}
                    </Card>
                  )}

                  {page === "backup" && (<>
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Archive} title="Record counts" help="Live counts that a backup should contain." />
                      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
                        {Object.entries(ownerData.counts ?? {}).map(([label,value]) => (
                          <Stat key={label} label={label.replaceAll("_"," ")} value={num(value as number | null)} />))}
                      </div>
                      <p className="mt-5 border-t border-stone-100 pt-4 text-xs leading-5 text-ink-400">{ownerData.note}</p>
                    </Card>
                    <Card elevation="flat" className="mt-4 rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={ShieldCheck} title="Backup checks" help="Only checks the owner recorded after verifying the provider." />
                      {data.role === "owner" && (
                        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                          <div className="flex-1"><TextField label="Check note" value={backupNote} onChange={(e) => setBackupNote(e.target.value)} placeholder="Example: Provider backup seen today" /></div>
                          <Button className="whitespace-nowrap" onClick={() => void ownerAction("Backup check recorded.", async () => {
                            await api.post("/monitor/backup/record", { status: "verified", note: backupNote.trim() }); setBackupNote("");
                          })}>Record verified</Button>
                        </div>
                      )}
                      {ownerData.records === null ? <p className="py-4 text-sm text-ink-600">Backup records unavailable. Apply the Monitor pages database update.</p>
                      : ownerData.records.length === 0 ? <p className="py-4 text-sm text-ink-600">No backup check recorded yet. This does not prove a backup exists.</p>
                      : <div className="divide-y divide-stone-100">{ownerData.records.map((r:any) => (
                        <div key={r.id} className="py-3.5">
                          <p className="text-sm font-medium capitalize text-ink-900">{r.status}{r.note ? ` · ${r.note}` : ""}</p>
                          <p className="mt-0.5 text-xs text-ink-400">{r.recorded_by} · {when(r.created_at)}</p>
                        </div>))}</div>}
                    </Card>
                  </>)}
                  </>)}
                </AnimatedSection>
                )}

                {page === "notes" && (
<AnimatedSection id="notes">
                  <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                    <SectionHeading icon={StickyNote} title="Team notes" help="Shared notes for owner, admin and support." />
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <div className="flex-1"><TextField label="Add a note" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="What should the team know?" /></div>
                      <Button className="whitespace-nowrap" onClick={() => void addNote()}>Save note</Button>
                    </div>
                    {notes === null ? <p className="mt-4 text-sm text-ink-600">Notes unavailable. Apply the notes database update, then refresh.</p>
                    : notes.length === 0 ? <p className="mt-4 text-sm text-ink-600">No notes yet.</p>
                    : <div className="mt-4 divide-y divide-stone-100">{notes.map((n) => (
                        <div key={n.id} className="py-3">
                          <p className="text-sm leading-5 text-ink-900">{n.body}</p>
                          <p className="mt-1 text-xs text-ink-400">{n.author_email} · {when(n.created_at)}</p>
                        </div>))}</div>}
                  </Card>
                </AnimatedSection>
)}

                {page === "access" && data.role === "owner" && (
                  <AnimatedSection id="access">
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Users} title="Monitor access" help="Owner full control. Admin can resolve errors. Support can only view." />
                      <div className="mb-5 divide-y divide-stone-100">
                        {founders.map((email) => (
                          <div key={email} className="flex min-h-[52px] items-center gap-3 py-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-600 text-xs font-medium text-white">
                              {email.slice(0, 1).toUpperCase()}
                            </span>
                            <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink-900">{email}</p>
                            <Badge tone="info">owner</Badge>
                          </div>
                        ))}
                        {roles.filter((r) => !founders.includes(r.email)).map((r) => (
                          <div key={r.email} className="flex min-h-[52px] items-center gap-3 py-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-100 text-xs font-medium text-ink-600">
                              {r.email.slice(0, 1).toUpperCase()}
                            </span>
                            <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink-900">{r.email}</p>
                            <Badge tone="neutral">{r.role}</Badge>
                            <button type="button" aria-label={`Remove ${r.email}`}
                              onClick={() => void removeRole(r.email)}
                              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-ink-400 transition-colors hover:bg-primary-50 hover:text-primary-700">
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                        <div className="flex-1">
                          <TextField label="Email" type="email" value={newEmail}
                            onChange={(e) => setNewEmail(e.target.value)} placeholder="person@example.com" />
                        </div>
                        <label className="block">
                          <span className="mb-1.5 block text-sm font-medium text-ink-900">Role</span>
                          <select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}
                            className="min-h-[48px] rounded-control border border-stone-200 bg-white px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600">
                            <option value="support">Support, view only</option>
                            <option value="admin">Admin, resolve errors</option>
                            <option value="owner">Owner, full control</option>
                          </select>
                        </label>
                        <Button className="whitespace-nowrap" onClick={() => void grantRole()}>Save access</Button>
                      </div>
                    </Card>
                  </AnimatedSection>
                )}

                {page === "settings" && (
                <AnimatedSection id="settings">
                  {!sys ? (
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <p className="text-sm text-ink-600">Settings unavailable right now.</p>
                    </Card>
                  ) : (
                  <div className="space-y-5">
                    {!sysAvailable && (
                      <Card elevation="flat" className="rounded-panel p-5">
                        <p className="text-sm font-medium text-ink-900">Database update needed</p>
                        <p className="mt-1 text-sm text-ink-600">Apply the system settings migration, then refresh. Controls stay read-only until then.</p>
                      </Card>
                    )}
                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={SettingsIcon} title="Maintenance mode"
                        help={sysActive ? "System is DOWN for everyone except Monitor login." : "Take the public system down with a clear message."}
                        action={<Badge tone={sysActive ? "danger" : "success"}>{sysActive ? "Down" : "Up"}</Badge>} />
                      <div className="divide-y divide-stone-100">
                        <Toggle label="Maintenance mode" help="Public pages show the maintenance page. You can still sign in and open Monitor."
                          checked={sys.maintenance_enabled} disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(v) => { setSys({ ...sys, maintenance_enabled: v }); setConfirmDown(false); }} />
                      </div>
                      <div className="mt-4 space-y-4">
                        <TextField label="Message people see" value={sys.maintenance_message}
                          disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(e) => setSys({ ...sys, maintenance_message: e.target.value })} />
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <label className="block">
                            <span className="mb-1.5 block text-sm font-medium text-ink-900">Starts (optional)</span>
                            <input type="datetime-local" disabled={data.role !== "owner" || !sysAvailable}
                              value={sys.maintenance_starts_at ? sys.maintenance_starts_at.slice(0, 16) : ""}
                              onChange={(e) => setSys({ ...sys, maintenance_starts_at: e.target.value ? new Date(e.target.value).toISOString() : null })}
                              className="min-h-[48px] w-full rounded-control border border-stone-200 bg-white px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600 disabled:opacity-50" />
                          </label>
                          <label className="block">
                            <span className="mb-1.5 block text-sm font-medium text-ink-900">Ends (optional)</span>
                            <input type="datetime-local" disabled={data.role !== "owner" || !sysAvailable}
                              value={sys.maintenance_ends_at ? sys.maintenance_ends_at.slice(0, 16) : ""}
                              onChange={(e) => setSys({ ...sys, maintenance_ends_at: e.target.value ? new Date(e.target.value).toISOString() : null })}
                              className="min-h-[48px] w-full rounded-control border border-stone-200 bg-white px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600 disabled:opacity-50" />
                          </label>
                        </div>
                        <p className="text-xs leading-5 text-ink-400">Leave the window empty for immediate down/up. With a window, maintenance turns itself on and off at those times.</p>
                      </div>
                    </Card>

                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Gauge} title="Feature toggles" help="Pause one part without taking the whole system down." />
                      <div className="divide-y divide-stone-100">
                        <Toggle label="Quizy" help="Lecturer quizzes and student quiz pages."
                          checked={sys.quizy_enabled} disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(v) => setSys({ ...sys, quizy_enabled: v })} />
                        <Toggle label="AI generation" help="AI question generation. Manual questions still work."
                          checked={sys.ai_enabled} disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(v) => setSys({ ...sys, ai_enabled: v })} />
                        <Toggle label="Submissions" help="New public submissions. Tracking and review stay open."
                          checked={sys.submissions_enabled} disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(v) => setSys({ ...sys, submissions_enabled: v })} />
                      </div>
                    </Card>

                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Activity} title="Announcement banner" help="One quiet line at the top of public pages." />
                      <div className="divide-y divide-stone-100">
                        <Toggle label="Show announcement" help="Shown to everyone except inside Monitor."
                          checked={sys.announcement_enabled} disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(v) => setSys({ ...sys, announcement_enabled: v })} />
                      </div>
                      <div className="mt-4">
                        <TextField label="Announcement text" value={sys.announcement_text}
                          disabled={data.role !== "owner" || !sysAvailable}
                          onChange={(e) => setSys({ ...sys, announcement_text: e.target.value })}
                          placeholder="e.g. Quizy is back. Thank you for waiting." />
                      </div>
                    </Card>

                    {data.role === "owner" ? (
                      <div className="space-y-3">
                        {confirmDown && (
                          <Card elevation="flat" className="rounded-panel border border-primary-200 bg-primary-50 p-5">
                            <p className="text-sm font-medium text-ink-900">Take the system down?</p>
                            <p className="mt-1 text-sm text-ink-600">Everyone except Monitor login will see the maintenance page. Tap Save again to confirm.</p>
                          </Card>
                        )}
                        <Button className="w-full sm:w-auto" disabled={sysSaving || !sysAvailable} onClick={() => void saveSettings()}>
                          {sysSaving ? "Saving…" : confirmDown ? "Confirm and save" : "Save settings"}
                        </Button>
                        {sys.updated_by && <p className="text-xs text-ink-400">Last changed by {sys.updated_by}{sys.updated_at ? ` · ${when(sys.updated_at)}` : ""}</p>}
                      </div>
                    ) : (
                      <p className="text-sm text-ink-600">Read only. Only the owner can change these controls.</p>
                    )}

                    <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={StickyNote} title="Audit log" help="Every owner change, newest first." />
                      {audit === null ? <p className="py-2 text-sm text-ink-600">Audit unavailable. Apply the system settings migration.</p>
                      : audit.length === 0 ? <p className="py-2 text-sm text-ink-600">No changes recorded yet.</p>
                      : <div className="divide-y divide-stone-100">{audit.map((row, i) => (
                          <div key={`${row.created_at}-${i}`} className="flex items-center gap-3 py-3">
                            <span className="h-2 w-2 shrink-0 rounded-full bg-primary-600" aria-hidden="true" />
                            <p className="min-w-0 flex-1 truncate text-sm text-ink-900">{row.action.replace(/_/g, " ")} · {row.actor_email}</p>
                            <p className="shrink-0 text-xs text-ink-400">{when(row.created_at)}</p>
                          </div>))}</div>}
                    </Card>
                  </div>
                  )}
                </AnimatedSection>
                )}

                {page === "access" && data.role !== "owner" && (
                  <Card elevation="flat" className="rounded-panel p-5 sm:p-6">
                    <p className="font-medium text-ink-900">This page is not available</p>
                    <p className="mt-1 text-sm text-ink-600">This page is not available.</p>
                  </Card>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <AnimatePresence>
        {cmdOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-start justify-center bg-ink-900/40 px-4 pt-24 backdrop-blur-sm"
            onClick={() => setCmdOpen(false)} role="dialog" aria-modal="true" aria-label="Search pages">
            <motion.div initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-md overflow-hidden rounded-panel bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-2 border-b border-stone-100 px-4">
                <Search size={16} className="text-ink-400" aria-hidden="true" />
                <input autoFocus value={cmdQuery} onChange={(e) => setCmdQuery(e.target.value)} placeholder="Go to page"
                  aria-label="Go to page" className="min-h-[52px] flex-1 text-base text-ink-900 outline-none" />
                <button type="button" aria-label="Close search" onClick={() => setCmdOpen(false)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink-400"><X size={16} aria-hidden="true" /></button>
              </div>
              <div className="max-h-80 overflow-y-auto p-2">
                {visibleNav
                  .filter((item) => item.label.toLowerCase().includes(cmdQuery.toLowerCase()))
                  .map((item) => (
                    <button key={item.id} type="button"
                      onClick={() => { setCmdOpen(false); setCmdQuery(""); goTo(item.id as SectionId); }}
                      className="flex min-h-[48px] w-full items-center gap-3 rounded-control px-3 text-left text-sm font-medium text-ink-900 hover:bg-stone-50">
                      <item.icon size={17} className="text-primary-700" aria-hidden="true" /> {item.label}
                    </button>
                  ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
