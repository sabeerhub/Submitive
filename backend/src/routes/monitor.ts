import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { supabase } from "../config/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requestMetrics } from "../services/errorEvents.js";
import {
  bucketMonitorSeries,
  formatBytes,
  isMonitorRole,
  lagosDayStart,
  monitorOwnerEmails,
  monitorSeriesRange,
  resolveMonitorRole,
  roleAtLeast,
  type MonitorRole,
  type MonitorSeriesDays,
} from "../services/monitor.js";

export const monitorRouter = Router();

/**
 * RBAC gate for every Monitor route. The founding owner email always has
 * access; everyone else needs a monitor_roles row (owner/admin/support).
 * Enforced here on the backend — hiding the page in the UI is not security.
 */
function requireMonitor(minimum: MonitorRole = "support") {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.owner?.email ?? "";
      let tableRole: unknown = null;
      const { data } = await supabase
        .from("monitor_roles")
        .select("role")
        .eq("email", email.toLowerCase())
        .maybeSingle();
      tableRole = data?.role ?? null;
      const role = resolveMonitorRole(email, tableRole);
      if (!roleAtLeast(role, minimum)) {
        return res.status(403).json({
          error: "Monitor is for the Submitiv owner team only.",
        });
      }
      req.monitorRole = role!;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Count rows, or null when the table/column is unavailable (honest, no fake 0). */
async function countRows(
  table: string,
  sinceColumn?: string,
  since?: Date
): Promise<number | null> {
  try {
    let query = supabase.from(table).select("id", { count: "exact", head: true });
    if (sinceColumn && since) query = query.gte(sinceColumn, since.toISOString());
    const { count, error } = await query;
    if (error) return null;
    return count ?? null;
  } catch {
    return null;
  }
}

async function countEvents(kind: string, since?: Date): Promise<number | null> {
  try {
    let query = supabase
      .from("error_events")
      .select("id", { count: "exact", head: true })
      .eq("kind", kind);
    if (since) query = query.gte("created_at", since.toISOString());
    const { count, error } = await query;
    if (error) return null;
    return count ?? null;
  } catch {
    return null;
  }
}

/**
 * Fetch every timestamp in a chart window, paging past PostgREST's row cap.
 * Returns null when the source cannot be read, so charts can say
 * "Unavailable" instead of drawing invented zeros.
 */
async function fetchTimestamps(
  table: string,
  column: string,
  start: Date,
  end: Date,
  kinds?: string[]
): Promise<string[] | null> {
  const pageSize = 1000;
  const values: string[] = [];
  try {
    for (let offset = 0; ; offset += pageSize) {
      let query = supabase
        .from(table)
        .select(column)
        .gte(column, start.toISOString())
        .lt(column, end.toISOString())
        .order(column, { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (kinds) query = query.in("kind", kinds);
      const { data, error } = await query;
      if (error || !data) return null;
      for (const row of data as unknown as Array<Record<string, unknown>>) {
        const value = row[column];
        if (typeof value === "string") values.push(value);
      }
      if (data.length < pageSize) break;
    }
    return values;
  } catch {
    return null;
  }
}

async function pingFrontend(): Promise<{ status: string; ms: number | null; url: string | null }> {
  const url = process.env.FRONTEND_URL ?? "https://submitive.vercel.app";
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { method: "GET", signal: controller.signal });
    clearTimeout(timer);
    return { status: res.ok ? "up" : "error", ms: Date.now() - started, url };
  } catch {
    return { status: "down", ms: Date.now() - started, url };
  }
}

monitorRouter.get(
  "/overview",
  requireAuth,
  requireMonitor("support"),
  asyncHandler(async (req, res) => {
    const today = lagosDayStart();
    const dbStarted = Date.now();
    const dbProbe = await countRows("owners");
    const dbMs = Date.now() - dbStarted;

    const [
      frontend,
      submissionsToday,
      quizzesToday,
      quizAttemptsToday,
      usersToday,
      workspacesToday,
      formsToday,
      totalUsers,
      totalWorkspaces,
      totalForms,
      totalSubmissions,
      totalQuizzes,
      totalFiles,
      errorsToday,
      authFailuresToday,
      rateLimitsToday,
      aiToday,
      aiTotal,
      aiFailuresToday,
    ] = await Promise.all([
      pingFrontend(),
      countRows("submissions", "submitted_at", today),
      countRows("quizzes", "created_at", today),
      countRows("quiz_attempts", "started_at", today),
      countRows("owners", "created_at", today),
      countRows("workspaces", "created_at", today),
      countRows("forms", "created_at", today),
      countRows("owners"),
      countRows("workspaces"),
      countRows("forms"),
      countRows("submissions"),
      countRows("quizzes"),
      countRows("submission_files"),
      countEvents("server_error", today),
      countEvents("auth_failure", today),
      countEvents("rate_limit", today),
      countEvents("ai_generation", today),
      countEvents("ai_generation"),
      countEvents("ai_failure", today),
    ]);

    // Storage: sum of workspace storage counters (real tracked bytes).
    let storageBytes: number | null = null;
    try {
      const { data, error } = await supabase.from("workspaces").select("storage_used_bytes");
      if (!error && data) {
        storageBytes = data.reduce(
          (sum: number, row: { storage_used_bytes?: number | null }) =>
            sum + (Number(row.storage_used_bytes) || 0),
          0
        );
      }
    } catch {
      storageBytes = null;
    }

    // Recent errors + security events (null = table not migrated yet).
    let recentErrors: unknown[] | null = null;
    let recentSecurity: unknown[] | null = null;
    try {
      const { data, error } = await supabase
        .from("error_events")
        .select("id, kind, method, path, status, message, actor_email, resolved_at, resolved_by, created_at")
        .in("kind", ["server_error", "ai_failure"])
        .order("created_at", { ascending: false })
        .limit(20);
      if (!error) recentErrors = data ?? [];
    } catch {
      recentErrors = null;
    }
    try {
      const { data, error } = await supabase
        .from("error_events")
        .select("id, kind, method, path, status, message, actor_email, created_at")
        .in("kind", ["auth_failure", "rate_limit"])
        .order("created_at", { ascending: false })
        .limit(20);
      if (!error) recentSecurity = data ?? [];
    } catch {
      recentSecurity = null;
    }

    const metrics = requestMetrics();
    res.json({
      role: req.monitorRole,
      generated_at: new Date().toISOString(),
      health: {
        frontend,
        backend: { status: "up", uptime_seconds: metrics.uptime_seconds },
        database: {
          status: dbProbe === null ? "unavailable" : "up",
          ms: dbProbe === null ? null : dbMs,
        },
      },
      today: {
        submissions: submissionsToday,
        quizzes_created: quizzesToday,
        quiz_attempts: quizAttemptsToday,
        new_users: usersToday,
        new_workspaces: workspacesToday,
        new_forms: formsToday,
        server_errors: errorsToday,
      },
      totals: {
        users: totalUsers,
        workspaces: totalWorkspaces,
        forms: totalForms,
        submissions: totalSubmissions,
        quizzes: totalQuizzes,
        files: totalFiles,
      },
      errors: { recent: recentErrors },
      security: {
        failed_logins_today: authFailuresToday,
        rate_limits_today: rateLimitsToday,
        recent: recentSecurity,
      },
      cost: {
        ai_generations_today: aiToday,
        ai_generations_total: aiTotal,
        ai_failures_today: aiFailuresToday,
        storage_bytes: storageBytes,
        storage_label: formatBytes(storageBytes),
        note: "Counts only. Provider bills live in Render, Supabase, Groq and Gemini dashboards.",
      },
      system: {
        deploy_version:
          process.env.RENDER_GIT_COMMIT?.slice(0, 7) ??
          process.env.GIT_COMMIT?.slice(0, 7) ??
          "two-step-flow-v1",
        node: process.version,
        ...metrics,
      },
    });
  })
);

monitorRouter.get(
  "/timeseries",
  requireAuth,
  requireMonitor("support"),
  asyncHandler(async (req, res) => {
    const days = z
      .enum(["7", "30"])
      .default("30")
      .transform((value) => Number(value) as MonitorSeriesDays)
      .parse(req.query.days);
    const now = new Date();
    const { start, end } = monitorSeriesRange(days, now);
    const [submissions, quizzes, errors] = await Promise.all([
      fetchTimestamps("submissions", "submitted_at", start, end),
      fetchTimestamps("quizzes", "created_at", start, end),
      fetchTimestamps("error_events", "created_at", start, end, [
        "server_error",
        "ai_failure",
      ]),
    ]);

    res.json({
      days,
      timezone: "Africa/Lagos",
      generated_at: now.toISOString(),
      unavailable: {
        submissions: submissions === null,
        quizzes: quizzes === null,
        errors: errors === null,
      },
      series: bucketMonitorSeries(days, { submissions, quizzes, errors }, now),
    });
  })
);

monitorRouter.get(
  "/roles",
  requireAuth,
  requireMonitor("owner"),
  asyncHandler(async (_req, res) => {
    const { data, error } = await supabase
      .from("monitor_roles")
      .select("email, role, granted_by, created_at, updated_at")
      .order("created_at", { ascending: true });
    if (error) throw new AppError(error.message, 500);
    res.json({
      roles: data ?? [],
      founding_owners: monitorOwnerEmails(),
    });
  })
);

monitorRouter.put(
  "/roles",
  requireAuth,
  requireMonitor("owner"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        email: z.string().trim().toLowerCase().email("Enter a correct email."),
        role: z.enum(["owner", "admin", "support"]),
      })
      .parse(req.body ?? {});
    const { data, error } = await supabase
      .from("monitor_roles")
      .upsert(
        {
          email: body.email,
          role: body.role,
          granted_by: req.owner!.email.toLowerCase(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "email" }
      )
      .select("email, role, granted_by, created_at, updated_at")
      .single();
    if (error) throw new AppError(error.message, 500);
    res.json({ role: data });
  })
);

monitorRouter.delete(
  "/roles/:email",
  requireAuth,
  requireMonitor("owner"),
  asyncHandler(async (req, res) => {
    const email = decodeURIComponent(req.params.email).trim().toLowerCase();
    if (monitorOwnerEmails().includes(email)) {
      throw new AppError("The founding owner cannot be removed from Monitor.", 400);
    }
    if (email === req.owner!.email.toLowerCase()) {
      throw new AppError("You cannot remove your own Monitor access.", 400);
    }
    const { error } = await supabase.from("monitor_roles").delete().eq("email", email);
    if (error) throw new AppError(error.message, 500);
    res.json({ ok: true });
  })
);

monitorRouter.patch(
  "/errors/:id/resolve",
  requireAuth,
  requireMonitor("admin"),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { data, error } = await supabase
      .from("error_events")
      .update({
        resolved_at: new Date().toISOString(),
        resolved_by: req.owner!.email.toLowerCase(),
      })
      .eq("id", id)
      .select("id, resolved_at, resolved_by")
      .single();
    if (error) throw new AppError(error.message, 500);
    res.json({ error_event: data });
  })
);

export { isMonitorRole };
