import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { supabase } from "../config/supabase.js";
import { AppError } from "../middleware/errorHandler.js";
import { assertOwnerHasWorkspace, assertWorkspaceRole, getOwnerWorkspaceIds, getWorkspaceRole } from "../services/authorization.js";
import { canChangeRole, canManageTeam, canRemoveMember, hashInviteToken, inviteState, newInviteToken, type WorkspaceRole } from "../services/team.js";
import { sendWorkspaceInvite } from "../services/email.js";
import { canDeleteWorkspace, canEditWorkspace, prefEnabled } from "../services/settings.js";
import { inviteAccountLimiter, workspaceCreateLimiter } from "../middleware/rateLimiter.js";
import { bucketDaily, dashboardSubmission, isValidTimeZone, reviewBreakdown, topForms } from "../services/analytics.js";

export const workspacesRouter = Router();

const createWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[a-z0-9-]+$/, "Slug must be lowercase letters, numbers, and hyphens only"),
});

// All routes below require an authenticated Workspace Owner.
workspacesRouter.use(requireAuth);

workspacesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const workspaceIds = await getOwnerWorkspaceIds(req.owner!.id);
    if (workspaceIds.length === 0) return res.json({ workspaces: [] });

    const { data: memberships } = await supabase
      .from("workspace_members").select("workspace_id, role").eq("owner_id", req.owner!.id);
    const roleByWorkspace = new Map((memberships ?? []).map((m) => [m.workspace_id, m.role]));
    const { data, error } = await supabase
      .from("workspaces")
      .select("id, name, slug, logo_url, brand_color, plan, storage_used_bytes, storage_limit_bytes, created_at")
      .in("id", workspaceIds).is("deleted_at", null)
      .order("created_at", { ascending: false });
    if (error) throw new AppError(error.message, 500);

    res.json({ workspaces: (data ?? []).map((w) => ({ ...w, role: roleByWorkspace.get(w.id) ?? "member" })) });
  })
);

workspacesRouter.post(
  "/",
  workspaceCreateLimiter,
  asyncHandler(async (req, res) => {
    const body = createWorkspaceSchema.parse(req.body);

    const { data: workspace, error: wsError } = await supabase
      .from("workspaces")
      .insert({ owner_id: req.owner!.id, name: body.name, slug: body.slug })
      .select()
      .single();
    if (wsError) {
      if (wsError.code === "23505") {
        throw new AppError("That workspace URL is already taken. Try a different name.", 409);
      }
      throw new AppError(wsError.message, 500);
    }

    const { error: memberError } = await supabase
      .from("workspace_members")
      .insert({ workspace_id: workspace.id, owner_id: req.owner!.id, role: "owner", accepted_at: new Date().toISOString() });
    if (memberError) throw new AppError(memberError.message, 500);

    res.status(201).json({ workspace });
  })
);

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Workspace name needs at least 2 characters.").max(80),
  slug: z.string().trim().min(3).max(40).regex(/^[a-z0-9-]+$/, "Slug must be lowercase letters, numbers, and hyphens only"),
  brand_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Choose a valid colour."),
  logo_url: z.string().trim().url("Enter a valid logo URL.").max(500).nullable().optional(),
  description: z.string().trim().max(280).nullable().optional(),
});

/** PATCH /api/workspaces/:id — workspace settings, owner/admin only. */
workspacesRouter.patch("/:id", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const role = await getWorkspaceRole(req.owner!.id, workspaceId);
  if (!role) throw new AppError("Not found", 404);
  if (!canEditWorkspace(role)) throw new AppError("Only workspace owners and admins can change workspace settings.", 403);
  const body = updateWorkspaceSchema.parse(req.body);
  const { data, error } = await supabase.from("workspaces")
    .update({ name: body.name, slug: body.slug, brand_color: body.brand_color.toUpperCase(),
      logo_url: body.logo_url || null, description: body.description || null,
      updated_at: new Date().toISOString() })
    .eq("id", workspaceId)
    .select("id, name, slug, logo_url, brand_color, description, plan, storage_used_bytes, storage_limit_bytes, created_at")
    .single();
  if (error?.code === "23505") throw new AppError("That workspace URL is already taken. Try a different slug.", 409);
  if (error) throw new AppError(error.message, 500);
  res.json({ workspace: { ...data, role } });
}));

/** DELETE /api/workspaces/:id — owner only, typed slug confirmation. Cascades forms, Quizy, submissions. */
workspacesRouter.delete("/:id", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const role = await getWorkspaceRole(req.owner!.id, workspaceId);
  if (!role) throw new AppError("Not found", 404);
  if (!canDeleteWorkspace(role)) throw new AppError("Only the workspace owner can delete this workspace. You can leave it instead.", 403);
  const body = z.object({ confirm_slug: z.string().min(1) }).parse(req.body ?? {});
  const { data: ws } = await supabase.from("workspaces").select("slug").eq("id", workspaceId).maybeSingle();
  if (!ws) throw new AppError("Not found", 404);
  if (body.confirm_slug.trim() !== ws.slug) throw new AppError("Type the workspace slug exactly to delete it.", 400);
  const { error } = await supabase.from("workspaces").delete().eq("id", workspaceId);
  if (error) throw new AppError(error.message, 500);
  res.json({ success: true });
}));

/**
 * GET /api/workspaces/:id/analytics?days=30&tz=Africa/Lagos
 * Real counts from submission rows only — daily volume bucketed in the
 * caller's timezone, previous-period total for the delta, review-status
 * breakdown, and top forms. Zeros are real zeros; nothing is seeded.
 */
workspacesRouter.get(
  "/:id/analytics",
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.params.id);
    await assertOwnerHasWorkspace(req.owner!.id, workspaceId);

    const days = Math.min(Math.max(Math.floor(Number(req.query.days ?? 30)) || 30, 7), 90);
    const timeZone = typeof req.query.tz === "string" && req.query.tz ? req.query.tz : "UTC";
    if (!isValidTimeZone(timeZone)) {
      throw new AppError("tz must be a valid IANA timezone, e.g. Africa/Lagos", 400);
    }

    // Fetch current + previous windows, with slack for timezone offsets;
    // exact calendar-day bucketing happens in bucketDaily.
    const now = new Date();
    const since = new Date(now.getTime() - (days * 2 + 2) * 24 * 60 * 60 * 1000);

    const submissions: any[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase
        .from("submissions")
        .select("submitted_at, form_id, status, review_status")
        .eq("workspace_id", workspaceId)
        .gte("submitted_at", since.toISOString())
        .order("submitted_at", { ascending: true }).order("id", { ascending: true })
        .range(offset, offset + 999);
      if (error) throw new AppError(error.message, 500);
      submissions.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }

    const { data: forms, error: formsError } = await supabase
      .from("forms")
      .select("id, title, status")
      .eq("workspace_id", workspaceId);
    if (formsError) throw new AppError(formsError.message, 500);

    const { daily, total_submissions, previous_period_total, currentRows } = bucketDaily(
      submissions,
      days,
      timeZone,
      now
    );
    const titlesById = new Map((forms ?? []).map((f) => [f.id, f.title]));

    // Lecturer dashboard lists: the real pending-review queue (oldest
    // first, actionable completed rows only) and the latest submissions.
    const listSelect =
      "id, form_id, reference_number, submitter_name, submitter_email, submitter_registration_number, status, review_status, submitted_at";
    const [pendingRes, recentRes, quizRes] = await Promise.all([
      supabase
        .from("submissions")
        .select(listSelect, { count: "exact" })
        .eq("workspace_id", workspaceId)
        .eq("review_status", "pending")
        .eq("status", "completed")
        .order("submitted_at", { ascending: true })
        .limit(5),
      supabase
        .from("submissions")
        .select(listSelect)
        .eq("workspace_id", workspaceId)
        .order("submitted_at", { ascending: false })
        .limit(5),
      // Quizy tables may not be migrated yet on older databases: a failed
      // count reports null (unavailable), never a fake zero, and must not
      // break the rest of the dashboard.
      supabase
        .from("quizzes")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("status", "published"),
    ]);
    if (pendingRes.error) throw new AppError(pendingRes.error.message, 500);
    if (recentRes.error) throw new AppError(recentRes.error.message, 500);

    res.json({
      pending_review: {
        count: pendingRes.count ?? 0,
        items: (pendingRes.data ?? []).map((row) => dashboardSubmission(row as any, titlesById)),
      },
      recent_submissions: (recentRes.data ?? []).map((row) => dashboardSubmission(row as any, titlesById)),
      live_quizzes: quizRes.error ? null : quizRes.count ?? 0,
      daily,
      total_submissions,
      previous_period_total,
      review_status: reviewBreakdown(currentRows),
      top_forms: topForms(currentRows, titlesById),
      total_forms: forms?.length ?? 0,
      live_forms: (forms ?? []).filter((f) => f.status === "live").length,
      days,
      timezone: timeZone,
    });
  })
);

const MANAGE_MSG = "Only workspace owners and admins can manage the team.";
const inviteSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  role: z.enum(["admin", "member"]).default("member"),
});

async function inviteView(invite: any) {
  const [{ data: ws }, { data: inviter }] = await Promise.all([
    supabase.from("workspaces").select("id, name, slug").eq("id", invite.workspace_id).maybeSingle(),
    invite.invited_by
      ? supabase.from("owners").select("email, full_name").eq("id", invite.invited_by).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return {
    id: invite.id, email: invite.email, role: invite.role,
    status: inviteState(invite), expires_at: invite.expires_at, created_at: invite.created_at,
    workspace: ws, inviter: inviter ? { name: inviter.full_name ?? inviter.email, email: inviter.email } : null,
  };
}

async function createInvite(req: any, workspaceId: string, emailRaw: string, role: "admin" | "member") {
  await assertWorkspaceRole(req.owner.id, workspaceId, ["owner", "admin"], MANAGE_MSG);
  const email = emailRaw.trim().toLowerCase();
  const { data: existingOwner } = await supabase.from("owners").select("id, notification_prefs").eq("email", email).maybeSingle();
  if (existingOwner) {
    const existingRole = await getWorkspaceRole(existingOwner.id, workspaceId);
    if (existingRole) throw new AppError("That person is already a member of this workspace.", 409);
  }
  const { data: pending } = await supabase.from("workspace_invites").select("id, expires_at")
    .eq("workspace_id", workspaceId).eq("email", email).eq("status", "pending").maybeSingle();
  if (pending && inviteState({ status: "pending", expires_at: pending.expires_at }) === "pending") {
    throw new AppError("An invite is already pending for that email. Revoke it first to send a new one.", 409);
  }
  if (pending) await supabase.from("workspace_invites").update({ status: "revoked" }).eq("id", pending.id);
  const token = newInviteToken();
  const { data: invite, error } = await supabase.from("workspace_invites")
    .insert({ workspace_id: workspaceId, email, role, token: token.hash, status: "pending", invited_by: req.owner.id, expires_at: token.expiresAt })
    .select("*").single();
  if (error) throw new AppError(error.message, 500);
  const inviteUrl = `${process.env.FRONTEND_URL ?? ""}/invite/${token.raw}`;
  const { data: ws } = await supabase.from("workspaces").select("name").eq("id", workspaceId).maybeSingle();
  let emailSent = false;
  const inviteEmailAllowed = !existingOwner || prefEnabled(existingOwner.notification_prefs, "team_invite_email");
  try {
    if (!inviteEmailAllowed) throw new Error("invitee turned off team invite emails");
    emailSent = await sendWorkspaceInvite({
      to: email, workspaceName: ws?.name ?? "a workspace",
      inviterName: req.owner.full_name ?? req.owner.email, role, inviteUrl,
    });
  } catch { emailSent = false; }
  return { invite: await inviteView(invite), invite_url: inviteUrl, email_sent: emailSent, has_account: !!existingOwner };
}

/** GET members + pending invites (invites visible to owner/admin only) + my role. */
workspacesRouter.get("/:id/members", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const myRole = await assertWorkspaceRole(req.owner!.id, workspaceId, ["owner", "admin", "member"], MANAGE_MSG);
  const { data, error } = await supabase.from("workspace_members")
    // !owner_id names the FK column: live DB has more than one
    // workspace_members -> owners relationship, so a bare owners embed is
    // ambiguous to PostgREST and errors.
    .select("id, role, invited_at, accepted_at, owner:owners!owner_id(id, email, full_name, avatar_url)")
    .eq("workspace_id", workspaceId).order("invited_at", { ascending: true });
  if (error) throw new AppError(error.message, 500);
  let invites: unknown[] = [];
  if (canManageTeam(myRole as WorkspaceRole)) {
    const { data: rows } = await supabase.from("workspace_invites").select("*")
      .eq("workspace_id", workspaceId).eq("status", "pending").order("created_at", { ascending: false });
    invites = await Promise.all((rows ?? []).filter((r) => inviteState(r) === "pending").map(inviteView));
  }
  res.json({ members: data, invites, my_role: myRole });
}));

/** POST invite by email link — works whether or not they have an account yet. */
workspacesRouter.post("/:id/invites", inviteAccountLimiter, asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const body = inviteSchema.parse(req.body);
  res.status(201).json(await createInvite(req, workspaceId, body.email, body.role));
}));

/** Legacy path kept: now creates a proper invite instead of instant membership. */
workspacesRouter.post("/:id/members", inviteAccountLimiter, asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const body = inviteSchema.parse(req.body);
  res.status(201).json(await createInvite(req, workspaceId, body.email, body.role));
}));

workspacesRouter.delete("/:id/invites/:inviteId", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  await assertWorkspaceRole(req.owner!.id, workspaceId, ["owner", "admin"], MANAGE_MSG);
  const { error } = await supabase.from("workspace_invites").update({ status: "revoked" })
    .eq("id", z.string().uuid().parse(req.params.inviteId)).eq("workspace_id", workspaceId).eq("status", "pending");
  if (error) throw new AppError(error.message, 500);
  res.json({ success: true });
}));

workspacesRouter.patch("/:id/members/:memberId", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const actor = await assertWorkspaceRole(req.owner!.id, workspaceId, ["owner", "admin"], MANAGE_MSG);
  const body = z.object({ role: z.enum(["admin", "member"]) }).parse(req.body);
  const { data: member } = await supabase.from("workspace_members").select("id, role, owner_id")
    .eq("id", z.string().uuid().parse(req.params.memberId)).eq("workspace_id", workspaceId).maybeSingle();
  if (!member) throw new AppError("Not found", 404);
  if (!canChangeRole(actor as WorkspaceRole, member.role, body.role)) {
    throw new AppError("You cannot change that person's role. Ask the workspace owner.", 403);
  }
  const { error } = await supabase.from("workspace_members").update({ role: body.role }).eq("id", member.id);
  if (error) throw new AppError(error.message, 500);
  res.json({ success: true });
}));

workspacesRouter.delete("/:id/members/:memberId", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const actor = await assertWorkspaceRole(req.owner!.id, workspaceId, ["owner", "admin"], MANAGE_MSG);
  const { data: member } = await supabase.from("workspace_members").select("id, role")
    .eq("id", z.string().uuid().parse(req.params.memberId)).eq("workspace_id", workspaceId).maybeSingle();
  if (!member) throw new AppError("Not found", 404);
  if (!canRemoveMember(actor as WorkspaceRole, member.role)) {
    throw new AppError(member.role === "owner" ? "The workspace owner can't be removed." : "Admins can remove members only. Ask the workspace owner.", 403);
  }
  const { error } = await supabase.from("workspace_members").delete().eq("id", member.id);
  if (error) throw new AppError(error.message, 500);
  res.json({ success: true });
}));

/** Leave a workspace you were invited to (owner cannot leave their own). */
workspacesRouter.post("/:id/leave", asyncHandler(async (req, res) => {
  const workspaceId = z.string().uuid().parse(req.params.id);
  const role = await getWorkspaceRole(req.owner!.id, workspaceId);
  if (!role) throw new AppError("Not found", 404);
  if (role === "owner") throw new AppError("The workspace owner cannot leave. Transfer ownership first.", 400);
  const { error } = await supabase.from("workspace_members").delete()
    .eq("workspace_id", workspaceId).eq("owner_id", req.owner!.id);
  if (error) throw new AppError(error.message, 500);
  res.json({ success: true });
}));

// ---- Invited-person side -------------------------------------------------
// NOTE: registered after /:id routes; "invites" is not a uuid so no clash
// with /:id/members (uuid parse would 400, these literal paths match first
// only if declared before — Express matches in order, so keep them here and
// rely on the distinct segment count: /invites/mine vs /:id/members).

async function loadInviteByToken(raw: string) {
  const { data } = await supabase.from("workspace_invites").select("*").eq("token", hashInviteToken(raw)).maybeSingle();
  if (!data) throw new AppError("This invite link is not valid.", 404);
  return data;
}

async function respondToInvite(req: any, invite: any, accept: boolean) {
  if (!req.owner.emailVerified) throw new AppError("Verify your email first, then accept this invite.", 403);
  if (inviteState(invite) !== "pending") throw new AppError(`This invite is ${inviteState(invite)}.`, 410);
  if (invite.email.toLowerCase() !== req.owner.email.toLowerCase()) {
    throw new AppError("This invite was sent to a different email. Sign in with that email to accept.", 403);
  }
  if (!accept) {
    await supabase.from("workspace_invites").update({ status: "declined" }).eq("id", invite.id).eq("status","pending");
    return { declined: true };
  }
  const existing = await getWorkspaceRole(req.owner.id, invite.workspace_id);
  if (!existing) {
    const { error } = await supabase.from("workspace_members").insert({
      workspace_id: invite.workspace_id, owner_id: req.owner.id, role: invite.role,
      accepted_at: new Date().toISOString(),
    });
    if (error && error.code !== "23505") throw new AppError(error.message, 500);
  }
  await supabase.from("workspace_invites")
    .update({ status: "accepted", accepted_at: new Date().toISOString() }).eq("id", invite.id).eq("status","pending");
  const { data: ws } = await supabase.from("workspaces").select("id, name, slug").eq("id", invite.workspace_id).maybeSingle();
  return { accepted: true, workspace: ws, role: invite.role };
}

/** My pending invites (in-app banner/card). */
workspacesRouter.get("/invites/mine", asyncHandler(async (req, res) => {
  if (!req.owner!.emailVerified) return res.json({ invites: [] });
  const { data } = await supabase.from("workspace_invites").select("*")
    .eq("email", req.owner!.email.toLowerCase()).eq("status", "pending")
    .order("created_at", { ascending: false });
  const pending = (data ?? []).filter((r) => inviteState(r) === "pending");
  res.json({ invites: await Promise.all(pending.map(inviteView)) });
}));

workspacesRouter.post("/invites/by-id/:inviteId/accept", asyncHandler(async (req, res) => {
  const { data } = await supabase.from("workspace_invites").select("*")
    .eq("id", z.string().uuid().parse(req.params.inviteId)).maybeSingle();
  if (!data) throw new AppError("Not found", 404);
  res.json(await respondToInvite(req, data, true));
}));

workspacesRouter.post("/invites/by-id/:inviteId/decline", asyncHandler(async (req, res) => {
  const { data } = await supabase.from("workspace_invites").select("*")
    .eq("id", z.string().uuid().parse(req.params.inviteId)).maybeSingle();
  if (!data) throw new AppError("Not found", 404);
  res.json(await respondToInvite(req, data, false));
}));

workspacesRouter.post("/invites/:token/accept", asyncHandler(async (req, res) => {
  res.json(await respondToInvite(req, await loadInviteByToken(req.params.token), true));
}));

workspacesRouter.post("/invites/:token/decline", asyncHandler(async (req, res) => {
  res.json(await respondToInvite(req, await loadInviteByToken(req.params.token), false));
}));

/** Public invite preview for the email-link landing (token is the capability). */
export const invitePublicRouter = Router();
invitePublicRouter.get("/:token", asyncHandler(async (req, res) => {
  const invite = await loadInviteByToken(req.params.token);
  if (inviteState(invite) !== "pending") throw new AppError("This invite is no longer available.",404);
  res.json({ invite: await inviteView(invite) });
}));
