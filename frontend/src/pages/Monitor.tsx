import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity, AlertTriangle, ArrowLeft, BarChart3, Coins, Database, Gauge,
  Download, Globe, HeartPulse, LayoutGrid, RefreshCw, Search, Server, ShieldCheck, StickyNote, Trash2, Users, X,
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

const NAV = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "health", label: "Health", icon: HeartPulse },
  { id: "errors", label: "Errors", icon: AlertTriangle },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "usage", label: "Usage", icon: Coins },
  { id: "system", label: "System", icon: Gauge },
] as const;
type SectionId = (typeof NAV)[number]["id"] | "access" | "notes";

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
  id: SectionId; children: React.ReactNode; className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.section
      id={id}
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: reduceMotion ? 0 : 0.42, ease: [0.16, 1, 0.3, 1] }}
      className={`scroll-mt-24 lg:scroll-mt-8 ${className}`}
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
      {detail && <p className="mt-0.5 truncate text-xs text-ink-400">{detail}</p>}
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
  const [active, setActive] = useState<SectionId>("overview");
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
      if (e.key === "Escape") setCmdOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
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
    const sections = [...NAV.map((item) => item.id), "access"]
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!sections.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setActive(visible.target.id as SectionId);
      },
      { rootMargin: "-18% 0px -62% 0px", threshold: [0, 0.2, 0.5] }
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [data]);

  const refresh = () => {
    void load();
    void loadSeries(period);
  };

  const goTo = (id: SectionId) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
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

  const navButton = (item: (typeof NAV)[number], mobile = false) => {
    const Icon = item.icon;
    const selected = active === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => goTo(item.id)}
        aria-current={selected ? "true" : undefined}
        className={mobile
          ? "relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1 rounded-control px-1 text-[11px] font-medium"
          : "relative flex min-h-[44px] w-full items-center gap-3 rounded-control px-3 text-sm font-medium"}
      >
        {selected && (
          <motion.span
            layoutId={mobile ? "monitor-mobile-active" : "monitor-side-active"}
            className={`absolute inset-0 ${mobile ? "bg-primary-50" : "bg-ink-900"} rounded-control`}
            transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
        <span className={`relative flex ${mobile ? "flex-col items-center gap-1" : "items-center gap-3"} ${selected ? (mobile ? "text-primary-700" : "text-white") : "text-ink-600"}`}>
          <Icon size={mobile ? 19 : 18} aria-hidden="true" />
          <span>{item.label}</span>
        </span>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#F2F2F7] text-ink-900">
      <a href="#monitor-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-control focus:bg-primary-700 focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>

      <div className="mx-auto flex min-h-screen w-full max-w-[1440px]">
        {/* Desktop side navigation */}
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-stone-200/80 bg-white/85 px-4 py-6 backdrop-blur-xl lg:flex xl:w-72">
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

          <nav aria-label="Monitor sections" className="mt-7 flex flex-col gap-1">
            {NAV.map((item) => navButton(item))}
            {data?.role === "owner" && (
              <button
                type="button"
                onClick={() => goTo("access")}
                aria-current={active === "access" ? "true" : undefined}
                className="relative flex min-h-[44px] w-full items-center gap-3 rounded-control px-3 text-sm font-medium"
              >
                {active === "access" && (
                  <motion.span layoutId="monitor-side-active" className="absolute inset-0 rounded-control bg-ink-900"
                    transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }} />
                )}
                <span className={`relative flex items-center gap-3 ${active === "access" ? "text-white" : "text-ink-600"}`}>
                  <Users size={18} aria-hidden="true" /> Access
                </span>
              </button>
            )}
          </nav>

          <div className="mt-auto space-y-3">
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
        </aside>

        <div className="min-w-0 flex-1">
          {/* Mobile top navigation */}
          <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/85 px-4 py-3 backdrop-blur-xl lg:hidden">
            <div className="flex items-center gap-2">
              <Wordmark className="text-lg" />
              <Badge tone="info">Monitor</Badge>
              {data && <Badge tone="neutral">{data.role}</Badge>}
              <button type="button" onClick={() => setCmdOpen(true)} aria-label="Search sections"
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

          <main id="monitor-main" className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-12 lg:pt-10 xl:px-10">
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

            {data && (
              <div className="mt-5 space-y-5">
                <AnimatedSection id="analytics">
                  <Card elevation="flat" className="overflow-hidden rounded-panel p-5 sm:p-6">
                    <SectionHeading
                      icon={BarChart3}
                      title="Activity"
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

                <AnimatedSection id="health">
                  <div className="mb-4 flex items-end justify-between gap-3 px-1">
                    <div>
                      <h2 className="text-xl font-medium tracking-tight text-ink-900">Health</h2>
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

                <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                  <AnimatedSection id="errors">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={AlertTriangle} title="Errors" help="Last server and AI failures, newest first." />
                      <div className="mb-4 flex gap-2">
                        <input value={errQuery} onChange={(e) => setErrQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void searchErrors(); }}
                          placeholder="Search errors" aria-label="Search errors"
                          className="min-h-[44px] flex-1 rounded-control border border-stone-200 px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600" />
                        <Button variant="outline" size="sm" onClick={() => void searchErrors()}><Search size={15} aria-hidden="true" /> Search</Button>
                        <Button variant="outline" size="sm" onClick={() => void exportReport()}><Download size={15} aria-hidden="true" /> Export</Button>
                      </div>
                      <EventList rows={errResults ?? data.errors.recent} empty="No errors recorded. Good."
                        canResolve={data.role !== "support"} onResolve={resolveError} />
                    </Card>
                  </AnimatedSection>

                  <AnimatedSection id="security">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={ShieldCheck} title="Security" help="Failed logins and rate-limit blocks today." />
                      <div className="mb-4 grid grid-cols-2 gap-4 rounded-card bg-stone-50 p-4">
                        <Stat label="Failed logins" value={num(data.security.failed_logins_today)} />
                        <Stat label="Rate limits" value={num(data.security.rate_limits_today)} />
                      </div>
                      <EventList rows={data.security.recent} empty="No security events recorded." />
                    </Card>
                  </AnimatedSection>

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

                  <AnimatedSection id="system">
                    <Card elevation="flat" className="h-full rounded-panel p-5 sm:p-6">
                      <SectionHeading icon={Gauge} title="System" help="This backend process since its last restart." />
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
                </div>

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

                {data.role === "owner" && (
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
              </div>
            )}
          </main>
        </div>
      </div>

      <AnimatePresence>
        {cmdOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-start justify-center bg-ink-900/40 px-4 pt-24 backdrop-blur-sm"
            onClick={() => setCmdOpen(false)} role="dialog" aria-modal="true" aria-label="Search sections">
            <motion.div initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-md overflow-hidden rounded-panel bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-2 border-b border-stone-100 px-4">
                <Search size={16} className="text-ink-400" aria-hidden="true" />
                <input autoFocus value={cmdQuery} onChange={(e) => setCmdQuery(e.target.value)} placeholder="Go to section"
                  aria-label="Go to section" className="min-h-[52px] flex-1 text-base text-ink-900 outline-none" />
                <button type="button" aria-label="Close search" onClick={() => setCmdOpen(false)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink-400"><X size={16} aria-hidden="true" /></button>
              </div>
              <div className="max-h-80 overflow-y-auto p-2">
                {[...NAV, ...(data?.role === "owner" ? [{ id: "access" as SectionId, label: "Access", icon: Users }] : []),
                  { id: "notes" as SectionId, label: "Team notes", icon: StickyNote }]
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

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Monitor sections"
        className="fixed inset-x-3 bottom-3 z-40 rounded-panel border border-stone-200/80 bg-white/90 p-1.5 shadow-lg backdrop-blur-xl lg:hidden"
        style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}
      >
        <div className="flex">
          {NAV.slice(0, 5).map((item) => navButton(item, true))}
        </div>
      </nav>
    </div>
  );
}
