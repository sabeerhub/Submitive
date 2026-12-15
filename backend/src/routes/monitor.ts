import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { supabase } from "../config/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requestMetrics } from "../services/errorEvents.js";
import { getSystemSettings, invalidateSettingsCache, isMaintenanceActive, normalizeSettings } from "../services/systemSettings.js";
import { deleteFirebaseUser, getFirebaseUser, setFirebaseEmailVerified, setFirebaseUserDisabled } from "../config/firebase.js";
import { processPasswordReset } from "../services/passwordReset.js";
import { anonymizedEmail, canDoUserAction, isProtectedAccount, type UserAction } from "../services/userManagement.js";
import { averageScore, evaluateAlerts } from "../services/monitorPages.js";
import { sendMonitorAlert } from "../services/email.js";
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
  maskEmail, maskName, maskRegistration, redactEmails,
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
const isSupport = (req: Request) => req.monitorRole === "support";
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
      const role = resolveMonitorRole(email, tableRole, process.env, req.owner?.emailVerified === true);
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
      if (!error) recentErrors = (data ?? []).map((r:any)=>isSupport(req)?{...r,actor_email:maskEmail(r.actor_email),resolved_by:maskEmail(r.resolved_by)}:r);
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
      if (!error) recentSecurity = (data ?? []).map((r:any)=>isSupport(req)?{...r,actor_email:maskEmail(r.actor_email)}:r);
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
  res.json({errors:(data??[]).map((r:any)=>isSupport(req)?{...r,actor_email:maskEmail(r.actor_email)}:r)});
}));

// Support export: CSV report of recent errors + security events.
monitorRouter.get("/export", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  res.setHeader("Content-Type","text/csv"); res.setHeader("Content-Disposition","attachment; filename=submitiv-report.csv");
  res.write("created_at,kind,method,path,status,message,actor_email,resolved_at\n");
  for(let offset=0;;offset+=500){
    const {data,error}=await supabase.from("error_events").select("kind,method,path,status,message,actor_email,resolved_at,created_at").order("created_at",{ascending:false}).order("id",{ascending:true}).range(offset,offset+499);
    if(error){res.destroy(new Error("Export failed"));return;}
    for(const r of (data??[]) as any[]) res.write([r.created_at,r.kind,r.method,r.path,r.status,r.message,isSupport(req)?maskEmail(r.actor_email):r.actor_email,r.resolved_at].map(csvCell).join(",")+"\n");
    if(!data||data.length<500)break;
  }
  res.end();
}));

// Support notes: shared team notes, every role can read and add.
monitorRouter.get("/notes", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const {data,error}=await supabase.from("monitor_notes").select("id,author_email,body,created_at").order("created_at",{ascending:false}).limit(50);
  if(error) return res.json({notes:null});
  res.json({notes:(data??[]).map((r:any)=>isSupport(req)?{...r,author_email:maskEmail(r.author_email)}:r)});
}));
monitorRouter.post("/notes", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const body=z.object({body:z.string().trim().min(1).max(1000)}).parse(req.body??{});
  const {data,error}=await supabase.from("monitor_notes").insert({author_email:req.owner!.email.toLowerCase(),body:body.body}).select("id,author_email,body,created_at").single();
  if(error) throw new AppError("Notes are not available right now.",503);
  res.status(201).json({note:data});
}));


// Users: real accounts from owners. Never returns firebase_uid or secrets.
monitorRouter.get("/users", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const q=isSupport(req)?"":monitorSearchTerm(req.query.q);
  const today=lagosDayStart();
  const weekAgo=new Date(today.getTime()-6*24*60*60*1000);
  let query=supabase.from("owners").select("id,email,full_name,created_at,disabled_at,anonymized_at").order("created_at",{ascending:false}).limit(50);
  if(q) query=query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
  const [total,newToday,new7d,list]=await Promise.all([
    countRows("owners"),
    countRows("owners","created_at",today),
    countRows("owners","created_at",weekAgo),
    query,
  ]);
  let listData=list.data as unknown[]|null;
  if(list.error){ // disabled_at migration not applied yet: honest fallback
    let fb=supabase.from("owners").select("id,email,full_name,created_at").order("created_at",{ascending:false}).limit(50);
    if(q) fb=fb.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
    const retry=await fb; if(retry.error) return res.json({total,new_today:newToday,new_7d:new7d,users:null});
    listData=retry.data as unknown[];
  }
  const rows=(listData??[]) as Array<{id:string;email:string;full_name:string|null;created_at:string;disabled_at?:string|null;anonymized_at?:string|null}>;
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
    users:rows.map(r=>({id:r.id,email:isSupport(req)?maskEmail(r.email):r.email,full_name:isSupport(req)?maskName(r.full_name):r.full_name,created_at:r.created_at,disabled:!!r.disabled_at,anonymized:!!r.anonymized_at,workspaces:workspaceCounts?workspaceCounts[r.id]??0:null})),
  });
}));



// ---- Standard user management. Support view only, admin limited,
// owner disable/delete/roles. Every action audited. No passwords ever.
async function auditUser(req:Request, action:string, detail:Record<string,unknown>){
  const {error}=await supabase.from("monitor_audit").insert({actor_email:req.owner!.email.toLowerCase(),action,detail});
  return !error;
}
async function loadTarget(id:string){
  const {data,error}=await supabase.from("owners").select("id,firebase_uid,email,full_name,avatar_url,created_at").eq("id",id).maybeSingle();
  if(error||!data) throw new AppError("User not found.",404);
  let extra:{disabled_at?:string|null;anonymized_at?:string|null}={};
  const ex=await supabase.from("owners").select("disabled_at,anonymized_at").eq("id",id).maybeSingle();
  if(!ex.error&&ex.data) extra=ex.data as typeof extra;
  return {...(data as any),...extra};
}
function guardAction(req:Request, action:UserAction){
  if(!canDoUserAction(req.monitorRole,action)) throw new AppError("This page is not available.",403);
}
function guardProtected(req:Request,target:{email:string}){
  if(isProtectedAccount({targetEmail:target.email,actorEmail:req.owner!.email,foundingOwners:monitorOwnerEmails()}))
    throw new AppError("This account is protected.",400);
}
monitorRouter.get("/users/:id", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const id=z.string().uuid().parse(req.params.id);
  const target=await loadTarget(id);
  const [{data:members},{data:roleRow}]=await Promise.all([
    supabase.from("workspace_members").select("workspace_id,role,workspaces(name,slug,owner_id)").eq("owner_id",id),
    supabase.from("monitor_roles").select("role").eq("email",String(target.email).toLowerCase()).maybeSingle(),
  ]);
  let firebase:unknown=null;
  try{ firebase=await getFirebaseUser(target.firebase_uid); }catch{ firebase=null; }
  res.json({user:{
    id:target.id,email:isSupport(req)?maskEmail(target.email):target.email,full_name:isSupport(req)?maskName(target.full_name):target.full_name,created_at:target.created_at,
    disabled:!!target.disabled_at,anonymized:!!target.anonymized_at,
    monitor_role:monitorOwnerEmails().includes(String(target.email).toLowerCase())?"owner":(roleRow?.role??null),
    firebase,
    workspaces:((members??[]) as any[]).map(m=>({id:m.workspace_id,role:m.role,name:m.workspaces?.name??"Workspace",slug:m.workspaces?.slug??null,is_workspace_owner:m.workspaces?.owner_id===id})),
  }});
}));
for(const action of ["disable","enable"] as const){
  monitorRouter.post(`/users/:id/${action}`, requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
    guardAction(req,action);
    const target=await loadTarget(z.string().uuid().parse(req.params.id));
    guardProtected(req,target);
    try{ await setFirebaseUserDisabled(target.firebase_uid, action==="disable"); }
    catch{ throw new AppError("Account service unavailable right now.",503); }
    await supabase.from("owners").update({disabled_at:action==="disable"?new Date().toISOString():null}).eq("id",target.id);
    const audited=await auditUser(req,`user_${action}`,{target_email:target.email});
    res.json({ok:true,disabled:action==="disable",audited});
  }));
}
monitorRouter.post("/users/:id/password-reset", requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
  guardAction(req,"password_reset");
  const target=await loadTarget(z.string().uuid().parse(req.params.id)); guardProtected(req,target);
  const sent=await processPasswordReset(target.email);
  const audited=await auditUser(req,"user_password_reset",{target_email:target.email,sent});
  if(!sent) throw new AppError("Reset email could not be sent right now.",503);
  res.json({ok:true,audited});
}));
monitorRouter.post("/users/:id/verify-email", requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
  guardAction(req,"verify_email");
  const target=await loadTarget(z.string().uuid().parse(req.params.id)); guardProtected(req,target);
  try{ await setFirebaseEmailVerified(target.firebase_uid); }
  catch{ throw new AppError("Account service unavailable right now.",503); }
  const audited=await auditUser(req,"user_verify_email",{target_email:target.email});
  res.json({ok:true,audited});
}));
monitorRouter.put("/users/:id/monitor-role", requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
  guardAction(req,"monitor_role");
  const body=z.object({role:z.enum(["owner","admin","support","none"])}).parse(req.body??{});
  const target=await loadTarget(z.string().uuid().parse(req.params.id));
  guardProtected(req,target);
  const email=String(target.email).toLowerCase();
  if(body.role==="none"){
    const {error}=await supabase.from("monitor_roles").delete().eq("email",email);
    if(error) throw new AppError("Role could not be changed right now.",503);
  } else {
    const {error}=await supabase.from("monitor_roles").upsert({email,role:body.role,granted_by:req.owner!.email.toLowerCase(),updated_at:new Date().toISOString()},{onConflict:"email"});
    if(error) throw new AppError("Role could not be changed right now.",503);
  }
  const audited=await auditUser(req,"user_monitor_role",{target_email:email,role:body.role});
  res.json({ok:true,role:body.role==="none"?null:body.role,audited});
}));
monitorRouter.put("/users/:id/workspaces/:workspaceId/role", requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
  guardAction(req,"workspace_role");
  const body=z.object({role:z.enum(["admin","member"])}).parse(req.body??{});
  const target=await loadTarget(z.string().uuid().parse(req.params.id));
  const workspaceId=z.string().uuid().parse(req.params.workspaceId);
  const {data:member}=await supabase.from("workspace_members").select("role").eq("owner_id",target.id).eq("workspace_id",workspaceId).maybeSingle();
  if(!member) throw new AppError("User is not in this workspace.",404);
  if((member as any).role==="owner") throw new AppError("Workspace owner role cannot be changed here.",400);
  const {error}=await supabase.from("workspace_members").update({role:body.role}).eq("owner_id",target.id).eq("workspace_id",workspaceId);
  if(error) throw new AppError("Role could not be changed right now.",503);
  const audited=await auditUser(req,"user_workspace_role",{target_email:target.email,workspace_id:workspaceId,role:body.role});
  res.json({ok:true,audited});
}));
monitorRouter.delete("/users/:id/workspaces/:workspaceId", requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
  guardAction(req,"remove_workspace");
  const target=await loadTarget(z.string().uuid().parse(req.params.id));
  const workspaceId=z.string().uuid().parse(req.params.workspaceId);
  const {data:member}=await supabase.from("workspace_members").select("role").eq("owner_id",target.id).eq("workspace_id",workspaceId).maybeSingle();
  if(!member) throw new AppError("User is not in this workspace.",404);
  if((member as any).role==="owner") throw new AppError("Workspace owner cannot be removed.",400);
  const {error}=await supabase.from("workspace_members").delete().eq("owner_id",target.id).eq("workspace_id",workspaceId);
  if(error) throw new AppError("User could not be removed right now.",503);
  const audited=await auditUser(req,"user_remove_workspace",{target_email:target.email,workspace_id:workspaceId});
  res.json({ok:true,audited});
}));
monitorRouter.delete("/users/:id", requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
  guardAction(req,"delete");
  const body=z.object({confirm_email:z.string().trim().toLowerCase().email()}).parse(req.body??{});
  const target=await loadTarget(z.string().uuid().parse(req.params.id));
  guardProtected(req,target);
  if(body.confirm_email!==String(target.email).toLowerCase()) throw new AppError("Type the user email exactly to confirm.",400);
  try{ await deleteFirebaseUser(target.firebase_uid); }catch{ /* already gone in Firebase: still anonymize DB */ }
  await supabase.from("monitor_roles").delete().eq("email",String(target.email).toLowerCase());
  await supabase.from("workspace_members").delete().eq("owner_id",target.id);
  const {error}=await supabase.from("owners").update({
    email:anonymizedEmail(target.id),full_name:null,avatar_url:null,
    firebase_uid:`deleted-${target.id}`,anonymized_at:new Date().toISOString(),disabled_at:new Date().toISOString(),
  }).eq("id",target.id);
  if(error) throw new AppError("Delete needs the user management database update first.",503);
  const audited=await auditUser(req,"user_delete_anonymize",{target_email:target.email});
  res.json({ok:true,audited});
}));


// ---- Full owner pages: Workspaces, Submissions, Quizy, Alerts, Audit, Backup.
async function auditMonitor(req:Request, action:string, detail:Record<string,unknown>){
  const {error}=await supabase.from("monitor_audit").insert({actor_email:req.owner!.email.toLowerCase(),action,detail});
  return !error;
}
async function safeList(table:string, cols:string, orderCol:string, q:string, searchCols:string[]){
  let query=supabase.from(table).select(cols).order(orderCol,{ascending:false}).limit(50);
  if(q) query=query.or(searchCols.map(c=>`${c}.ilike.%${q}%`).join(","));
  const {data,error}=await query;
  return error?null:((data??[]) as any[]);
}
async function countsBy(table:string, col:string, ids:string[]){
  if(!ids.length) return {} as Record<string,number>;
  const out:Record<string,number>={};
  const results=await Promise.all(ids.map(async id=>{
    const {count,error}=await supabase.from(table).select("id",{count:"exact",head:true}).eq(col,id);
    return {id,count:error?null:count??null};
  }));
  for(const r of results){ if(r.count===null) return null; out[r.id]=r.count; }
  return out;
}
async function fetchAllPaged(table:string, cols:string, col:string, ids:string[]){
  const rows:any[]=[];
  for(let offset=0;;offset+=1000){
    const {data,error}=await supabase.from(table).select(cols).in(col,ids).order("id",{ascending:true}).range(offset,offset+999);
    if(error||!data) return null;
    rows.push(...data);
    if(data.length<1000)break;
  }
  return rows;
}
monitorRouter.get("/workspaces", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const q=isSupport(req)?"":monitorSearchTerm(req.query.q); const today=lagosDayStart();
  const [total,newToday,rows]=await Promise.all([countRows("workspaces"),countRows("workspaces","created_at",today),
    safeList("workspaces","id,name,slug,plan,storage_used_bytes,created_at,deleted_at,owner_id","created_at",q,["name","slug"])]);
  if(rows===null) return res.json({total,new_today:newToday,storage_label:null,workspaces:null});
  const ids=rows.map(r=>r.id);
  const [members,forms,subs,owners]=await Promise.all([
    countsBy("workspace_members","workspace_id",ids),countsBy("forms","workspace_id",ids),countsBy("submissions","workspace_id",ids),
    supabase.from("owners").select("id,email").in("id",rows.map(r=>r.owner_id)).then(r=>r.error?null:Object.fromEntries(((r.data??[]) as any[]).map(o=>[o.id,o.email]))),
  ]);
  const storage=rows.reduce((sum,r)=>sum+Number(r.storage_used_bytes??0),0);
  res.json({total,new_today:newToday,storage_label:formatBytes(storage),workspaces:rows.map(r=>({
    id:r.id,name:r.name,slug:r.slug,plan:r.plan??"free",created_at:r.created_at,archived:!!r.deleted_at,
    owner_email:owners?(isSupport(req)?maskEmail(owners[r.owner_id]):owners[r.owner_id]??null):null,storage_label:formatBytes(Number(r.storage_used_bytes??0)),
    members:members?members[r.id]??0:null,forms:forms?forms[r.id]??0:null,submissions:subs?subs[r.id]??0:null}))});
}));
for(const action of ["archive","restore"] as const){
  monitorRouter.post(`/workspaces/:id/${action}`, requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const {error}=await supabase.from("workspaces").update({deleted_at:action==="archive"?new Date().toISOString():null}).eq("id",id);
    if(error) throw new AppError("Workspace could not be updated right now.",503);
    const audited=await auditMonitor(req,`workspace_${action}`,{workspace_id:id});
    res.json({ok:true,audited});
  }));
}
monitorRouter.get("/submissions", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const q=isSupport(req)?"":monitorSearchTerm(req.query.q); const today=lagosDayStart();
  const cols="id,reference_number,submitter_name,submitter_email,submitter_registration_number,status,review_status,score,max_score,submitted_at,form_id,workspace_id";
  let rows=await safeList("submissions",cols,"submitted_at",q,["reference_number","submitter_name","submitter_email","submitter_registration_number"]);
  if(rows===null) rows=await safeList("submissions","id,reference_number,submitter_name,submitter_email,status,submitted_at,form_id,workspace_id","submitted_at",q,["reference_number","submitter_name","submitter_email"]);
  const [total,newToday,completed,flagged]=await Promise.all([countRows("submissions"),countRows("submissions","submitted_at",today),
    supabase.from("submissions").select("id",{count:"exact",head:true}).eq("status","completed").then(r=>r.error?null:r.count??null),
    supabase.from("submissions").select("id",{count:"exact",head:true}).eq("status","flagged").then(r=>r.error?null:r.count??null)]);
  if(rows===null) return res.json({total,new_today:newToday,completed,flagged,submissions:null});
  const [forms,spaces]=await Promise.all([
    supabase.from("forms").select("id,title").in("id",rows.map(r=>r.form_id)).then(r=>r.error?null:Object.fromEntries(((r.data??[]) as any[]).map(f=>[f.id,f.title]))),
    supabase.from("workspaces").select("id,name").in("id",rows.map(r=>r.workspace_id)).then(r=>r.error?null:Object.fromEntries(((r.data??[]) as any[]).map(w=>[w.id,w.name]))),
  ]);
  res.json({total,new_today:newToday,completed,flagged,submissions:rows.map(r=>({...r,
    ...(isSupport(req)?{submitter_name:maskName(r.submitter_name),submitter_email:maskEmail(r.submitter_email),submitter_registration_number:maskRegistration(r.submitter_registration_number)}:{}),
    form_title:forms?forms[r.form_id]??null:null,workspace_name:spaces?spaces[r.workspace_id]??null:null}))});
}));
for(const action of ["flag","unflag"] as const){
  monitorRouter.post(`/submissions/:id/${action}`, requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const {data:cur}=await supabase.from("submissions").select("status").eq("id",id).maybeSingle();
    if(!cur) throw new AppError("Submission not found.",404);
    if(action==="flag"&&cur.status!=="completed") throw new AppError("Only completed submissions can be flagged.",409);
    if(action==="unflag"&&cur.status!=="flagged") throw new AppError("Submission is not flagged.",409);
    const {error}=await supabase.from("submissions").update({status:action==="flag"?"flagged":"completed"}).eq("id",id).eq("status",cur.status);
    if(error) throw new AppError("Submission could not be updated right now.",503);
    const audited=await auditMonitor(req,`submission_${action}`,{submission_id:id});
    res.json({ok:true,audited});
  }));
}
monitorRouter.get("/quizzes", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const q=isSupport(req)?"":monitorSearchTerm(req.query.q); const today=lagosDayStart();
  const [total,newToday,attemptsToday,rows]=await Promise.all([countRows("quizzes"),countRows("quizzes","created_at",today),
    countRows("quiz_attempts","started_at",today),
    safeList("quizzes","id,title,course_code,course_title,status,slug,workspace_id,created_at,published_at,closed_at","created_at",q,["title","course_code","course_title"])]);
  if(rows===null) return res.json({total,new_today:newToday,attempts_today:attemptsToday,quizzes:null});
  const ids=rows.map(r=>r.id);
  const [attemptCounts,spaces,attemptRows]=await Promise.all([countsBy("quiz_attempts","quiz_id",ids),
    supabase.from("workspaces").select("id,name").in("id",rows.map(r=>r.workspace_id)).then(r=>r.error?null:Object.fromEntries(((r.data??[]) as any[]).map(w=>[w.id,w.name]))),
    ids.length?fetchAllPaged("quiz_attempts","quiz_id,score,total_marks,submitted_at","quiz_id",ids):Promise.resolve([])]);
  res.json({total,new_today:newToday,attempts_today:attemptsToday,quizzes:rows.map(r=>({
    ...r,slug:isSupport(req)?null:r.slug,workspace_name:spaces?spaces[r.workspace_id]??null:null,
    attempts:attemptCounts?attemptCounts[r.id]??0:null,
    average_percent:attemptRows?averageScore(attemptRows.filter(a=>a.quiz_id===r.id&&a.submitted_at)):null}))});
}));
for(const action of ["close","reopen"] as const){
  monitorRouter.post(`/quizzes/:id/${action}`, requireAuth, requireMonitor("admin"), asyncHandler(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const {data:cur}=await supabase.from("quizzes").select("status,slug").eq("id",id).maybeSingle();
    if(!cur) throw new AppError("Quiz not found.",404);
    if(action==="close"&&cur.status!=="published") throw new AppError("Only published quizzes can be closed.",409);
    if(action==="reopen"&&(cur.status!=="closed"||!cur.slug)) throw new AppError("Only closed published quizzes can reopen.",409);
    const patch=action==="close"?{status:"closed",closed_at:new Date().toISOString()}:{status:"published",closed_at:null};
    const {error}=await supabase.from("quizzes").update(patch).eq("id",id).eq("status",cur.status);
    if(error) throw new AppError("Quiz could not be updated right now.",503);
    const audited=await auditMonitor(req,`quiz_${action}`,{quiz_id:id});
    res.json({ok:true,audited});
  }));
}
async function alertState(){
  const today=lagosDayStart();
  const [{settings,available},unresolved,failed,rate]=await Promise.all([getSystemSettings(),
    supabase.from("error_events").select("id",{count:"exact",head:true}).is("resolved_at",null).in("kind",["server_error","ai_failure"]).then(r=>r.error?null:r.count??null),
    countEvents("auth_failure",today),countEvents("rate_limit",today)]);
  const raw=settings as unknown as Record<string,unknown>;
  const prefs={alert_email_enabled:raw.alert_email_enabled!==false,
    alert_error_threshold:Number(raw.alert_error_threshold??5)||5,
    alert_failed_login_threshold:Number(raw.alert_failed_login_threshold??10)||10};
  const alerts=evaluateAlerts({unresolvedErrors:unresolved,failedLoginsToday:failed,rateLimitsToday:rate,
    maintenanceActive:isMaintenanceActive(settings),errorThreshold:prefs.alert_error_threshold,failedLoginThreshold:prefs.alert_failed_login_threshold});
  return {available,prefs,alerts,counts:{unresolved_errors:unresolved,failed_logins_today:failed,rate_limits_today:rate}};
}
monitorRouter.get("/alerts", requireAuth, requireMonitor("support"), asyncHandler(async(_req,res)=>{ res.json(await alertState()); }));
monitorRouter.put("/alerts", requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
  const body=z.object({alert_email_enabled:z.boolean(),alert_error_threshold:z.number().int().min(1).max(1000),
    alert_failed_login_threshold:z.number().int().min(1).max(1000)}).parse(req.body??{});
  const {error}=await supabase.from("system_settings").upsert({id:1,...body,updated_by:req.owner!.email.toLowerCase(),updated_at:new Date().toISOString()});
  if(error) throw new AppError("Alert settings need the Monitor pages database update first.",503);
  invalidateSettingsCache();
  const audited=await auditMonitor(req,"alert_settings_update",{...body});
  res.json({...(await alertState()),audited});
}));
monitorRouter.post("/alerts/test", requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
  const state=await alertState();
  const critical=state.alerts.filter(a=>a.level!=="info"||a.title!=="No active alerts");
  const detail=critical.length?critical.map(a=>`${a.title}: ${a.detail}`).join(" "):"Test alert. Monitor email is working.";
  const sent=state.prefs.alert_email_enabled
    ? await sendMonitorAlert({to:req.owner!.email,title:"Submitiv Monitor alert",detail,url:"https://submitive.vercel.app/monitor/alerts"}) : false;
  const audited=await auditMonitor(req,"alert_test_email",{sent,alerts:critical.length});
  if(!sent) throw new AppError(state.prefs.alert_email_enabled?"Alert email could not be sent right now.":"Alert email is turned off.",503);
  res.json({ok:true,sent,audited});
}));
monitorRouter.get("/audit", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const q=isSupport(req)?"":monitorSearchTerm(req.query.q);
  const rows=await safeList("monitor_audit","id,actor_email,action,detail,created_at","created_at",q,["actor_email","action"]);
  res.json({audit:rows===null?null:rows.map((r:any)=>isSupport(req)?{...r,actor_email:maskEmail(r.actor_email),detail:redactEmails(r.detail)}:r)});
}));
monitorRouter.get("/audit/export", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  res.setHeader("Content-Type","text/csv"); res.setHeader("Content-Disposition","attachment; filename=submitiv-audit.csv");
  res.write("created_at,actor_email,action,detail\n");
  for(let offset=0;;offset+=500){
    const {data,error}=await supabase.from("monitor_audit").select("created_at,actor_email,action,detail").order("created_at",{ascending:false}).order("id",{ascending:true}).range(offset,offset+499);
    if(error){res.destroy(new Error("Export failed"));return;}
    for(const r of (data??[]) as any[]) res.write([r.created_at,isSupport(req)?maskEmail(r.actor_email):r.actor_email,r.action,JSON.stringify(isSupport(req)?redactEmails(r.detail??{}):(r.detail??{}))].map(csvCell).join(",")+"\n");
    if(!data||data.length<500)break;
  }
  res.end();
}));
monitorRouter.get("/backup", requireAuth, requireMonitor("support"), asyncHandler(async(req,res)=>{
  const tables=["owners","workspaces","forms","submissions","quizzes","quiz_attempts","error_events","monitor_audit"];
  const counts:Record<string,number|null>={};
  await Promise.all(tables.map(async t=>{counts[t]=await countRows(t);}));
  const {data,error}=await supabase.from("backup_records").select("id,recorded_by,status,note,counts,created_at").order("created_at",{ascending:false}).limit(20);
  res.json({counts,records:error?null:(data??[]).map((r:any)=>isSupport(req)?{...r,recorded_by:maskEmail(r.recorded_by)}:r),
    note:"Submitiv cannot see provider backup history from here. Record a check only after you verify it in the provider dashboard."});
}));
monitorRouter.post("/backup/record", requireAuth, requireMonitor("owner"), asyncHandler(async(req,res)=>{
  const body=z.object({status:z.enum(["verified","failed","note"]),note:z.string().trim().max(500).default("")}).parse(req.body??{});
  const tables=["owners","workspaces","forms","submissions","quizzes","quiz_attempts"];
  const counts:Record<string,number|null>={};
  await Promise.all(tables.map(async t=>{counts[t]=await countRows(t);}));
  const {data,error}=await supabase.from("backup_records").insert({
    recorded_by:req.owner!.email.toLowerCase(),status:body.status,note:body.note,counts})
    .select("id,recorded_by,status,note,counts,created_at").single();
  if(error) throw new AppError("Backup records need the Monitor pages database update first.",503);
  const audited=await auditMonitor(req,"backup_record",{status:body.status});
  res.status(201).json({record:data,audited});
}));

// System settings: every role can view; only the owner can change
// maintenance, feature toggles or the announcement. Every change is audited.
monitorRouter.get("/settings", requireAuth, requireMonitor("support"), asyncHandler(async (req,res)=>{
  const {settings,available}=await getSystemSettings();
  const {data:audit,error:auditError}=await supabase.from("monitor_audit")
    .select("actor_email,action,detail,created_at").order("created_at",{ascending:false}).limit(20);
  res.json({settings,available,maintenance_active:isMaintenanceActive(settings),audit:auditError?null:(audit??[]).map((r:any)=>isSupport(req)?{...r,actor_email:maskEmail(r.actor_email),detail:redactEmails(r.detail)}:r)});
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
