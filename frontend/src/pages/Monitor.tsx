import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, ArrowLeft, Coins, Gauge, HeartPulse,
  RefreshCw, ShieldCheck, Trash2, Users,
} from "lucide-react";
import { Card } from "../components/ui/Card.js";
import { Button } from "../components/ui/Button.js";
import { Badge } from "../components/ui/Badge.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import { TextField } from "../components/ui/TextField.js";
import { api } from "../lib/api.js";
import { useToast } from "../contexts/ToastContext.js";

type Role = "owner" | "admin" | "support";
interface ErrorRow {
  id: string; kind: string; method: string | null; path: string | null;
  status: number | null; message: string | null; actor_email: string | null;
  resolved_at?: string | null; created_at: string;
}
interface Overview {
  role: Role;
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
interface RoleRow { email: string; role: Role; granted_by: string | null; created_at: string }

const num = (v: number | null | undefined) =>
  v === null || v === undefined ? "Unavailable" : v.toLocaleString();
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const uptime = (s: number) =>
  s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} hr` : `${Math.floor(s / 86400)} days`;

function Section({ icon: Icon, title, help, children }: {
  icon: typeof Activity; title: string; help: string; children: React.ReactNode;
}) {
  return (
    <Card>
      <div className="flex items-start gap-3 mb-5">
        <span className="h-9 w-9 rounded-control bg-primary-50 text-primary-700 flex items-center justify-center shrink-0">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="font-medium text-ink-900">{title}</h2>
          <p className="text-sm text-ink-600 mt-0.5">{help}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-3">
      <p className="text-2xl font-medium text-ink-900 tabular-nums">{value}</p>
      <p className="text-xs text-ink-400 mt-0.5">{label}</p>
    </div>
  );
}

function HealthRow({ label, status, detail }: { label: string; status: string; detail: string }) {
  const up = status === "up";
  return (
    <div className="flex items-center gap-3 py-3">
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full shrink-0 ${up ? "bg-success-500" : "bg-primary-600"}`} />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-ink-900">{label}</p>
        <p className="text-xs text-ink-400 truncate">{detail}</p>
      </div>
      <Badge tone={up ? "success" : "danger"}>{up ? "Up" : status}</Badge>
    </div>
  );
}

function EventList({ rows, empty, canResolve, onResolve }: {
  rows: ErrorRow[] | null; empty: string;
  canResolve?: boolean; onResolve?: (id: string) => void;
}) {
  if (rows === null) {
    return <p className="text-sm text-ink-600">Unavailable. Apply the Monitor database update, then refresh.</p>;
  }
  if (rows.length === 0) return <p className="text-sm text-ink-600">{empty}</p>;
  return (
    <div className="divide-y divide-stone-100">
      {rows.map((row) => (
        <div key={row.id} className="py-3 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-ink-900 break-words">
              {row.method ?? ""} {row.path ?? row.kind}
              {row.status ? <span className="text-ink-400 font-normal"> · {row.status}</span> : null}
            </p>
            {row.message && <p className="text-sm text-ink-600 mt-0.5 break-words">{row.message}</p>}
            <p className="text-xs text-ink-400 mt-0.5">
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

export default function Monitor() {
  const toast = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [founders, setFounders] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("support");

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
      setError(err instanceof Error ? err.message : "Monitor could not load. Try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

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

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-stone-100 bg-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Wordmark className="text-xl" />
          <Badge tone="info">Monitor</Badge>
          {data && <Badge tone="neutral">{data.role}</Badge>}
          <div className="ml-auto flex items-center gap-2">
            <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-600 hover:text-ink-900 min-h-[44px] px-2">
              <ArrowLeft size={16} aria-hidden="true" /> Dashboard
            </Link>
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={16} aria-hidden="true" className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-6 sm:py-8">
        <h1 className="text-2xl sm:text-3xl font-display font-medium text-ink-900">System monitor</h1>
        <p className="text-sm text-ink-600 mt-1 mb-6">
          Is Submitiv working, and are people using it?
          {data ? ` Updated ${when(data.generated_at)}.` : ""}
        </p>

        {error && (
          <Card className="mb-5">
            <p className="font-medium text-ink-900">Monitor could not open</p>
            <p className="text-sm text-ink-600 mt-1">{error}</p>
            <Button className="mt-4" onClick={() => void load()}>Try again</Button>
          </Card>
        )}

        {loading && !data && <p className="text-sm text-ink-600">Loading real numbers…</p>}

        {data && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Section icon={HeartPulse} title="Health" help="Live check, made when you open or refresh this page.">
              <div className="divide-y divide-stone-100">
                <HealthRow label="Frontend" status={data.health.frontend.status}
                  detail={`${data.health.frontend.url ?? "URL unavailable"}${data.health.frontend.ms !== null ? ` · ${data.health.frontend.ms} ms` : ""}`} />
                <HealthRow label="Backend" status={data.health.backend.status}
                  detail={`Running ${uptime(data.health.backend.uptime_seconds)} since last restart`} />
                <HealthRow label="Database" status={data.health.database.status}
                  detail={data.health.database.ms !== null ? `Answered in ${data.health.database.ms} ms` : "No answer from database"} />
              </div>
            </Section>

            <Section icon={Activity} title="Today" help="Since midnight, Nigeria time. Real rows only.">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4">
                <Stat label="Submissions" value={num(data.today.submissions)} />
                <Stat label="Quizzes created" value={num(data.today.quizzes_created)} />
                <Stat label="Quiz attempts" value={num(data.today.quiz_attempts)} />
                <Stat label="New users" value={num(data.today.new_users)} />
                <Stat label="New workspaces" value={num(data.today.new_workspaces)} />
                <Stat label="Server errors" value={num(data.today.server_errors)} />
              </div>
              <p className="text-xs text-ink-400 mt-2">
                All time: {num(data.totals.users)} users · {num(data.totals.workspaces)} workspaces ·{" "}
                {num(data.totals.forms)} forms · {num(data.totals.submissions)} submissions ·{" "}
                {num(data.totals.quizzes)} quizzes · {num(data.totals.files)} files
              </p>
            </Section>

            <Section icon={AlertTriangle} title="Errors" help="Last server and AI failures, newest first.">
              <EventList rows={data.errors.recent} empty="No errors recorded. Good."
                canResolve={data.role !== "support"} onResolve={resolveError} />
            </Section>

            <Section icon={ShieldCheck} title="Security" help="Failed logins and rate-limit blocks today.">
              <div className="grid grid-cols-2 gap-x-4 mb-2">
                <Stat label="Failed logins today" value={num(data.security.failed_logins_today)} />
                <Stat label="Rate limits today" value={num(data.security.rate_limits_today)} />
              </div>
              <EventList rows={data.security.recent} empty="No security events recorded." />
            </Section>

            <Section icon={Coins} title="Cost and usage" help="Usage counts that drive the bills.">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4">
                <Stat label="AI generations today" value={num(data.cost.ai_generations_today)} />
                <Stat label="AI generations all time" value={num(data.cost.ai_generations_total)} />
                <Stat label="AI failures today" value={num(data.cost.ai_failures_today)} />
                <Stat label="File storage used" value={data.cost.storage_label ?? "Unavailable"} />
              </div>
              <p className="text-xs text-ink-400 mt-2">{data.cost.note}</p>
            </Section>

            <Section icon={Gauge} title="System" help="This backend process since its last restart.">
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
                    <span className="font-medium text-ink-900 tabular-nums">{value}</span>
                  </div>
                ))}
              </div>
            </Section>

            {data.role === "owner" && (
              <Section icon={Users} title="Monitor access" help="Owner full control. Admin can resolve errors. Support can only view.">
                <div className="divide-y divide-stone-100 mb-5">
                  {founders.map((email) => (
                    <div key={email} className="flex items-center gap-3 py-3">
                      <p className="flex-1 min-w-0 text-sm font-medium text-ink-900 truncate">{email}</p>
                      <Badge tone="info">owner</Badge>
                    </div>
                  ))}
                  {roles.filter((r) => !founders.includes(r.email)).map((r) => (
                    <div key={r.email} className="flex items-center gap-3 py-3">
                      <p className="flex-1 min-w-0 text-sm font-medium text-ink-900 truncate">{r.email}</p>
                      <Badge tone="neutral">{r.role}</Badge>
                      <button type="button" aria-label={`Remove ${r.email}`}
                        onClick={() => void removeRole(r.email)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-control text-ink-400 hover:text-primary-700 hover:bg-primary-50">
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                  <div className="flex-1">
                    <TextField label="Email" type="email" value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)} placeholder="person@example.com" />
                  </div>
                  <label className="block">
                    <span className="block text-sm font-medium text-ink-900 mb-1.5">Role</span>
                    <select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}
                      className="min-h-[48px] rounded-control border border-stone-200 bg-white px-3.5 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-600">
                      <option value="support">Support, view only</option>
                      <option value="admin">Admin, resolve errors</option>
                      <option value="owner">Owner, full control</option>
                    </select>
                  </label>
                  <Button className="whitespace-nowrap" onClick={() => void grantRole()}>Save access</Button>
                </div>
              </Section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
