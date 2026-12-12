import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  AreaChart, Area, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell,
} from "recharts";
import { FileStack, Clock, PlusCircle, HardDrive, Inbox, Sparkles, TrendingUp, TrendingDown } from "lucide-react";
import { DashboardLayout } from "../components/DashboardLayout.js";
import { Card } from "../components/ui/Card.js";
import { Button } from "../components/ui/Button.js";
import { EmptyState } from "../components/EmptyState.js";
import { Skeleton, SkeletonRows } from "../components/ui/Skeleton.js";
import { StatusBadge } from "../components/ui/Badge.js";
import { useAuth } from "../contexts/AuthContext.js";
import { api } from "../lib/api.js";
import type { FormSummary } from "../types/domain.js";

interface Analytics {
  daily: { date: string; count: number }[];
  total_submissions: number;
  previous_period_total: number;
  review_status: {
    pending: number;
    reviewed: number;
    needs_correction: number;
    rejected: number;
    legacy: number;
  };
  top_forms: { form_id: string; title: string; count: number }[];
  total_forms: number;
  live_forms: number;
  days: number;
  timezone: string;
}

const PERIODS = [7, 30, 90] as const;

const REVIEW_SLICES = [
  { key: "pending", label: "Pending review", color: "#A8A29E" },
  { key: "reviewed", label: "Reviewed", color: "#1A0508" },
  { key: "needs_correction", label: "Needs correction", color: "#DC2626" },
  { key: "rejected", label: "Rejected", color: "#7F1D1D" },
  { key: "legacy", label: "Before review existed", color: "#D6D3D1" },
] as const;

function formatDay(dateKey: string): string {
  return new Date(`${dateKey}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function ChartTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: { value: number }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const count = payload[0].value;
  return (
    <div className="rounded-xl border border-stone-200 bg-white px-3 py-2 shadow-md">
      <p className="text-[13px] font-medium text-ink-900">
        {label ? new Date(`${label}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : ""}
      </p>
      <p className="text-[13px] text-ink-600">
        <span className="font-semibold text-primary-600">{count}</span>{" "}
        {count === 1 ? "submission" : "submissions"}
      </p>
    </div>
  );
}

export default function Dashboard() {
  const { activeWorkspace } = useAuth();
  const workspace = activeWorkspace;
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [formsError, setFormsError] = useState(false);
  const [days, setDays] = useState<number>(30);

  const loadAnalytics = useCallback(() => {
    if (!workspace) return;
    setAnalyticsError(false);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    api
      .get<Analytics>(`/workspaces/${workspace.id}/analytics?days=${days}&tz=${encodeURIComponent(tz)}`)
      .then(setAnalytics)
      .catch(() => {
        setAnalytics(null);
        setAnalyticsError(true);
      });
  }, [workspace, days]);

  const loadForms = useCallback(() => {
    if (!workspace) return;
    setFormsError(false);
    api
      .get<{ forms: FormSummary[] }>(`/forms/manage?workspace_id=${workspace.id}`)
      .then((res) => setForms(res.forms))
      .catch(() => setFormsError(true));
  }, [workspace]);

  useEffect(loadForms, [loadForms]);

  useEffect(loadAnalytics, [loadAnalytics]);

  const storageLimitGb = (workspace?.storage_limit_bytes ?? 5368709120) / 1024 / 1024 / 1024;
  const storageUsedGb = (workspace?.storage_used_bytes ?? 0) / 1024 / 1024 / 1024;
  const storagePct = Math.min(100, (storageUsedGb / storageLimitGb) * 100);

  const total = analytics?.total_submissions ?? 0;
  const previous = analytics?.previous_period_total ?? 0;
  const deltaPct = previous > 0 ? Math.round(((total - previous) / previous) * 100) : null;
  const reviewSlices = analytics
    ? REVIEW_SLICES.map((s) => ({ ...s, value: analytics.review_status[s.key] })).filter((s) => s.value > 0)
    : [];
  const reviewTotal = reviewSlices.reduce((sum, s) => sum + s.value, 0);
  const topMax = analytics?.top_forms[0]?.count ?? 0;

  return (
    <DashboardLayout title="Overview">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 mb-6">
        <motion.div initial={{ opacity: 1, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
          <Card>
            <p className="text-sm text-ink-600 flex items-center gap-1.5"><Inbox size={14} className="text-ink-400" /> Submissions · last {days} days</p>
            {analytics ? (
              <>
                <p className="text-3xl font-semibold text-ink-900 mt-2 font-display">{total}</p>
                <p className="text-[13px] text-ink-600 mt-1.5 flex items-center gap-1">
                  {deltaPct !== null ? (
                    <>
                      {deltaPct >= 0
                        ? <TrendingUp size={14} className="text-primary-600" />
                        : <TrendingDown size={14} className="text-ink-400" />}
                      <span className="font-medium text-ink-900">{deltaPct >= 0 ? "+" : ""}{deltaPct}%</span>
                      vs previous {days} days ({previous})
                    </>
                  ) : total > 0 ? (
                    <>New — none in the previous {days} days</>
                  ) : (
                    <>None yet in this period</>
                  )}
                </p>
              </>
            ) : analyticsError ? (
              <p className="text-sm text-ink-600 mt-2">Could not load.</p>
            ) : (
              <Skeleton className="h-9 w-16 mt-2" />
            )}
          </Card>
        </motion.div>
        <motion.div initial={{ opacity: 1, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}>
          <Card>
            <p className="text-sm text-ink-600 flex items-center gap-1.5"><Sparkles size={14} className="text-ink-400" /> Active Forms</p>
            {analytics ? (
              <p className="text-3xl font-semibold text-ink-900 mt-2 font-display">{analytics.live_forms}</p>
            ) : analyticsError ? (
              <p className="text-sm text-ink-600 mt-2">Could not load.</p>
            ) : (
              <Skeleton className="h-9 w-16 mt-2" />
            )}
          </Card>
        </motion.div>
        <motion.div initial={{ opacity: 1, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.1 }}>
          <Card>
            <p className="text-sm text-ink-600 flex items-center gap-1.5"><HardDrive size={14} className="text-ink-400" /> Storage</p>
            <p className="text-3xl font-semibold text-ink-900 mt-2 font-display">
              {storageUsedGb.toFixed(2)} <span className="text-base font-medium text-ink-400">/ {storageLimitGb.toFixed(0)} GB</span>
            </p>
            <div className="h-1.5 bg-stone-100 rounded-full mt-3 overflow-hidden">
              <motion.div
                className="h-full bg-primary-500 rounded-full"
                initial={{ width: 0 }}
                animate={{ width: `${storagePct}%` }}
                transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
          </Card>
        </motion.div>
      </div>

      <Card className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-semibold text-ink-900">Submissions</h2>
            <p className="text-[13px] text-ink-600 mt-0.5">
              Real counts from your workspace{analytics ? ` · ${analytics.timezone.replace(/_/g, " ")} time` : ""}
            </p>
          </div>
          <div className="flex rounded-full border border-stone-200 p-1" role="group" aria-label="Chart period">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDays(p)}
                aria-pressed={days === p}
                className={`min-h-[44px] min-w-[52px] rounded-full px-3 text-sm font-medium transition-colors ${
                  days === p ? "bg-ink-900 text-white" : "text-ink-600 hover:text-ink-900"
                }`}
              >
                {p}d
              </button>
            ))}
          </div>
        </div>
        {analyticsError ? (
          <div className="py-10 text-center">
            <p className="text-sm text-ink-600 mb-4">Analytics could not load. No numbers are shown rather than wrong ones.</p>
            <Button onClick={loadAnalytics}>Try again</Button>
          </div>
        ) : analytics ? (
          total === 0 ? (
            <div className="py-12 text-center">
              <Inbox size={24} className="mx-auto text-ink-400 mb-3" />
              <p className="font-medium text-ink-900">No submissions yet</p>
              <p className="text-sm text-ink-600 mt-1">Share your link and real numbers will appear here.</p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={analytics.daily} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke="#F5F5F4" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#78716C" }}
                  tickFormatter={formatDay}
                  interval="preserveStartEnd"
                  minTickGap={40}
                  axisLine={{ stroke: "#E7E5E4" }}
                  tickLine={false}
                />
                <YAxis tick={{ fontSize: 11, fill: "#78716C" }} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip />} cursor={{ stroke: "#DC2626", strokeOpacity: 0.3 }} />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="#DC2626"
                  strokeWidth={2.5}
                  fill="#FEE2E2"
                  fillOpacity={1}
                  activeDot={{ r: 4, fill: "#DC2626", stroke: "#FFFFFF", strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          )
        ) : (
          <Skeleton className="h-[240px]" />
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-6">
        <Card>
          <h2 className="font-semibold text-ink-900">Review status</h2>
          <p className="text-[13px] text-ink-600 mt-0.5 mb-4">Completed submissions · last {days} days</p>
          {analyticsError ? (
            <p className="text-sm text-ink-600 py-6 text-center">Could not load.</p>
          ) : !analytics ? (
            <Skeleton className="h-[180px]" />
          ) : reviewTotal === 0 ? (
            <p className="text-sm text-ink-600 py-10 text-center">Nothing to review yet — completed submissions will appear here.</p>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-5">
              <div className="relative shrink-0">
                <PieChart width={168} height={168}>
                  <Pie
                    data={reviewSlices}
                    dataKey="value"
                    nameKey="label"
                    innerRadius={56}
                    outerRadius={80}
                    paddingAngle={2}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  >
                    {reviewSlices.map((s) => (
                      <Cell key={s.key} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: number, name: string) => [`${value}`, name]}
                    contentStyle={{ borderRadius: 12, border: "1px solid #E7E5E4", fontSize: 13 }}
                  />
                </PieChart>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-2xl font-semibold text-ink-900 font-display">{reviewTotal}</span>
                  <span className="text-[11px] text-ink-600">completed</span>
                </div>
              </div>
              <ul className="w-full space-y-2.5">
                {REVIEW_SLICES.map((s) => (
                  <li key={s.key} className="flex items-center gap-2.5 text-sm">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                    <span className="text-ink-600 flex-1">{s.label}</span>
                    <span className="font-semibold text-ink-900">{analytics.review_status[s.key]}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="font-semibold text-ink-900">Top requests</h2>
          <p className="text-[13px] text-ink-600 mt-0.5 mb-4">Most submissions · last {days} days</p>
          {analyticsError ? (
            <p className="text-sm text-ink-600 py-6 text-center">Could not load.</p>
          ) : !analytics ? (
            <Skeleton className="h-[180px]" />
          ) : analytics.top_forms.length === 0 ? (
            <p className="text-sm text-ink-600 py-10 text-center">No submissions yet — your busiest requests will rank here.</p>
          ) : (
            <ul className="space-y-4">
              {analytics.top_forms.map((form) => (
                <li key={form.form_id}>
                  <Link
                    to={`/dashboard/forms/${form.form_id}`}
                    className="flex items-center justify-between gap-3 min-h-[44px] -my-2 py-2 group"
                  >
                    <span className="text-sm font-medium text-ink-900 truncate group-hover:underline">{form.title}</span>
                    <span className="text-sm font-semibold text-ink-900 shrink-0">{form.count}</span>
                  </Link>
                  <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary-500 rounded-full"
                      style={{ width: `${topMax > 0 ? (form.count / topMax) * 100 : 0}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-semibold text-ink-900">Your submission forms</h2>
          {forms && forms.length > 0 && (
            <Link to="/dashboard/forms" className="text-sm text-primary-700 hover:underline">View all</Link>
          )}
        </div>

        {formsError ? (
          <div className="py-10 text-center" role="alert">
            <p className="font-medium text-ink-900">Your forms could not load</p>
            <p className="text-sm text-ink-600 mt-1 mb-4">This does not mean they are gone. Check your connection and try again.</p>
            <Button onClick={loadForms}>Try again</Button>
          </div>
        ) : forms === null ? (
          <SkeletonRows count={3} />
        ) : forms.length === 0 ? (
          <EmptyState
            icon={<FileStack size={20} />}
            title="No submission forms yet"
            description="Create your first form to get a shareable link, a countdown deadline, and a dashboard of everything that comes in."
            action={
              <Link to="/forms/new">
                <Button><PlusCircle size={16} /> Create your first submission</Button>
              </Link>
            }
          />
        ) : (
          <div className="divide-y divide-stone-100">
            {forms.slice(0, 5).map((form) => (
              <Link
                key={form.id}
                to={`/dashboard/forms/${form.id}`}
                className="flex items-center justify-between py-3.5 -mx-6 px-6 hover:bg-stone-50 transition-colors duration-fast"
              >
                <div>
                  <p className="font-medium text-ink-900">{form.title}</p>
                  <p className="text-xs text-ink-400 flex items-center gap-1.5 mt-1">
                    <Clock size={14} />
                    Closes {new Date(form.closes_at).toLocaleString()}
                  </p>
                </div>
                <StatusBadge status={form.status} />
              </Link>
            ))}
          </div>
        )}
      </Card>
    </DashboardLayout>
  );
}
