import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { supabase } from "../config/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requestMetrics } from "../services/errorEvents.js";
import { getSystemSettings, invalidateSettingsCache, isMaintenanceActive, normalizeSettings } from "../services/systemSettings.js";
import {
  bucketMonitorSeries,
  changePercent,
  csvCell,
  healthScore,
  formatBytes,
  isMonitorRole,
  lagosDayStart,
  monitorOwnerEmails,
  monitorSearchTerm,
  monitorSeriesRange,
  resolveMonitorRole,
  roleAtLeast,
  type MonitorRole,
  type MonitorSeriesDays,
} from "../services/monitor.js";

export const monitorRouter = Router();

/**
 * RBAC gate for every Monitor route. Owner access comes only from the
 * server env list; everyone else needs a monitor_roles row.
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
          error: "This page is not available.",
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

    const yesterdayStart = new Date(today.getTime() - 24*60*60*1000);
    const countBetween = async (table:string,col:string) => {
      try{ const {count,error}=await supabase.from(table).select("id",{count:"exact",head:true}).gte(col,yesterdayStart.toISOString()).lt(col,today.toISOString()); return error?null:(count??null);}catch{return null;}
    };
    const countEventsBetween = async (kind:string) => {
      try{ const {count,error}=await supabase.from("error_events").select("id",{count:"exact",head:true}).eq("kind",kind).gte("created_at",yesterdayStart.toISOString()).lt("created_at",today.toISOString()); return error?null:(count??null);}catch{return null;}
    };
    const [ySub,yQuiz,yAtt,yErr]=await Promise.all([
      countBetween("submissions","submitted_at"),countBetween("quizzes","created_at"),
      countBetween("quiz_attempts","started_at"),countEventsBetween("server_error")]);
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
      health_score: healthScore({frontend:frontend.status,backend:"up",database:dbProbe===null?"unavailable":"up"},metrics.error_rate_percent),
      change_percent: {
        submissions: changePercent(submissionsToday,ySub),
        quizzes_created: changePercent(quizzesToday,yQuiz),
        quiz_attempts: changePercent(quizAttemptsToday,yAtt),
        server_errors: changePercent(errorsToday,yErr),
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
    const [submissions, quizzes, errors, attempts] = await Promise.all([
      fetchTimestamps("submissions", "submitted_at", start, end),
      fetchTimestamps("quizzes", "created_at", start, end),
      fetchTimestamps("error_events", "created_at", start, end, [
        "server_error",
        "ai_failure",
      ]),
      fetchTimestamps("quiz_attempts", "started_at", start, end),
    ]);

    res.json({
      days,
      timezone: "Africa/Lagos",
      generated_at: now.toISOString(),
      unavailable: {
        submissions: submissions === null,
        quizzes: quizzes === null,
        errors: errors === null,
        attempts: attempts === null,
      },
      series: bucketMonitorSeries(days, { submissions, quizzes, errors, attempts }, now),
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
      throw new AppError("This access cannot be removed.", 400);
    }
    if (email === req.owner!.email.toLowerCase()) {
      throw new AppError("You cannot remove your own access.", 400);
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

// Live activity: real recent events merged, newest first.
monitorRouter.get("/activity", requireAuth, requireMonitor("support"), asyncHandler(async (_req,res)=>{
  const grab=async(table:string,cols:string,col:string)=>{try{const{data,error}=await supabase.from(table).select(cols).order(col,{ascending:false}).limit(10);return error?null:(data??[]);}catch{return null;}};
  const [subs,quizzes,spaces,errs]=await Promise.all([
    grab("submissions","reference_number,submitted_at","submitted_at"),
    grab("quizzes","title,created_at","created_at"),
    grab("workspaces","name,created_at","created_at"),
    grab("error_events","kind,path,resolved_at,created_at","created_at")]);
  if(subs===null&&quizzes===null&&spaces===null&&errs===null) return res.json({activity:null});
  const items:any[]=[];
  for(const r of (subs??[]) as any[]) items.push({type:"submission",label:`Submission ${r.reference_number??""}`.trim(),at:r.submitted_at});
  for(const r of (quizzes??[]) as any[]) items.push({type:"quiz",label:`Quiz created: ${r.title??"Untitled"}`,at:r.created_at});
  for(const r of (spaces??[]) as any[]) items.push({type:"workspace",label:`Workspace created: ${r.name??""}`,at:r.created_at});
  for(const r of (errs??[]) as any[]) if(r.resolved_at) items.push({type:"resolved",label:`Error resolved${r.path?`: ${r.path}`:""}`,at:r.resolved_at});
  items.sort((a,b)=>String(b.at).localeCompare(String(a.at)));
  res.json({activity:items.slice(0,20)});
}));

// Support search over recorded errors.
monitorRouter.get("/errors", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const q=String(req.query.q??"").trim().slice(0,120);
  let query=supabase.from("error_events").select("id,kind,method,path,status,message,actor_email,resolved_at,created_at").in("kind",["server_error","ai_failure"]).order("created_at",{ascending:false}).limit(50);
  if(q) query=query.or(`message.ilike.%${q.replace(/[%_,()]/g,"")}%,path.ilike.%${q.replace(/[%_,()]/g,"")}%`);
  const {data,error}=await query;
  if(error) return res.json({errors:null});
  res.json({errors:data??[]});
}));

// Support export: CSV report of recent errors + security events.
monitorRouter.get("/export", requireAuth, requireMonitor("support"), asyncHandler(async (_req,res)=>{
  const {data,error}=await supabase.from("error_events").select("kind,method,path,status,message,actor_email,resolved_at,created_at").order("created_at",{ascending:false}).limit(500);
  if(error) throw new AppError("Export is not available right now.",503);
  const head="created_at,kind,method,path,status,message,actor_email,resolved_at";
  const lines=(data??[]).map((r:any)=>[r.created_at,r.kind,r.method,r.path,r.status,r.message,r.actor_email,r.resolved_at].map(csvCell).join(","));
  res.setHeader("Content-Type","text/csv"); res.setHeader("Content-Disposition","attachment; filename=submitiv-report.csv");
  res.send([head,...lines].join("\n"));
}));

// Support notes: shared team notes, every role can read and add.
monitorRouter.get("/notes", requireAuth, requireMonitor("support"), asyncHandler(async (_req,res)=>{
  const {data,error}=await supabase.from("monitor_notes").select("id,author_email,body,created_at").order("created_at",{ascending:false}).limit(50);
  if(error) return res.json({notes:null});
  res.json({notes:data??[]});
}));
monitorRouter.post("/notes", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const body=z.object({body:z.string().trim().min(1).max(1000)}).parse(req.body??{});
  const {data,error}=await supabase.from("monitor_notes").insert({author_email:req.owner!.email.toLowerCase(),body:body.body}).select("id,author_email,body,created_at").single();
  if(error) throw new AppError("Notes are not available right now.",503);
  res.status(201).json({note:data});
}));


// Users: real accounts from owners. Never returns firebase_uid or secrets.
monitorRouter.get("/users", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const q=monitorSearchTerm(req.query.q);
  const today=lagosDayStart();
  const weekAgo=new Date(today.getTime()-6*24*60*60*1000);
  let query=supabase.from("owners").select("id,email,full_name,created_at").order("created_at",{ascending:false}).limit(50);
  if(q) query=query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
  const [total,newToday,new7d,list]=await Promise.all([
    countRows("owners"),
    countRows("owners","created_at",today),
    countRows("owners","created_at",weekAgo),
    query,
  ]);
  if(list.error) return res.json({total,new_today:newToday,new_7d:new7d,users:null});
  const rows=(list.data??[]) as Array<{id:string;email:string;full_name:string|null;created_at:string}>;
  let workspaceCounts: Record<string,number>|null=null;
  if(rows.length){
    const {data:members,error:memberError}=await supabase.from("workspace_members").select("owner_id").in("owner_id",rows.map(r=>r.id));
    if(!memberError&&members){
      workspaceCounts={};
      for(const m of members as Array<{owner_id:string}>) workspaceCounts[m.owner_id]=(workspaceCounts[m.owner_id]??0)+1;
    }
  } else workspaceCounts={};
  res.json({
    total,new_today:newToday,new_7d:new7d,
    users:rows.map(r=>({email:r.email,full_name:r.full_name,created_at:r.created_at,workspaces:workspaceCounts?workspaceCounts[r.id]??0:null})),
  });
}));


// System settings: every role can view; only the owner can change
// maintenance, feature toggles or the announcement. Every change is audited.
monitorRouter.get("/settings", requireAuth, requireMonitor("support"), asyncHandler(async (_req,res)=>{
  const {settings,available}=await getSystemSettings();
  const {data:audit,error:auditError}=await supabase.from("monitor_audit")
    .select("actor_email,action,detail,created_at").order("created_at",{ascending:false}).limit(20);
  res.json({settings,available,maintenance_active:isMaintenanceActive(settings),audit:auditError?null:(audit??[])});
}));
const settingsBody=z.object({
  maintenance_enabled:z.boolean(),
  maintenance_message:z.string().trim().min(1).max(300),
  maintenance_starts_at:z.string().datetime().nullable(),
  maintenance_ends_at:z.string().datetime().nullable(),
  quizy_enabled:z.boolean(),
  ai_enabled:z.boolean(),
  submissions_enabled:z.boolean(),
  announcement_enabled:z.boolean(),
  announcement_text:z.string().trim().max(200),
}).refine(v=>!v.maintenance_starts_at||!v.maintenance_ends_at||Date.parse(v.maintenance_ends_at)>Date.parse(v.maintenance_starts_at),
  {message:"Maintenance end must be after its start."});
monitorRouter.put("/settings", requireAuth, requireMonitor("owner"), asyncHandler(async (req,res)=>{
  const body=settingsBody.parse(req.body??{});
  const actor=req.owner!.email.toLowerCase();
  const {data,error}=await supabase.from("system_settings")
    .upsert({id:1,...body,updated_by:actor,updated_at:new Date().toISOString()})
    .select("*").single();
  if(error) throw new AppError("Settings are not available yet. Apply the system settings database update.",503);
  invalidateSettingsCache();
  const settings=normalizeSettings(data as Record<string,unknown>);
  await supabase.from("monitor_audit").insert({
    actor_email:actor,
    action:"settings_update",
    detail:{maintenance_enabled:body.maintenance_enabled,quizy_enabled:body.quizy_enabled,ai_enabled:body.ai_enabled,submissions_enabled:body.submissions_enabled,announcement_enabled:body.announcement_enabled,maintenance_starts_at:body.maintenance_starts_at,maintenance_ends_at:body.maintenance_ends_at},
  });
  res.json({settings,available:true,maintenance_active:isMaintenanceActive(settings)});
}));

export { isMonitorRole };
