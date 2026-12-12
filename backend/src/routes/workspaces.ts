import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { supabase } from "../config/supabase.js";
import { AppError } from "../middleware/errorHandler.js";
import { assertOwnerHasWorkspace, assertIsWorkspaceOwnerRole, getOwnerWorkspaceIds } from "../services/authorization.js";
import { bucketDaily, isValidTimeZone, reviewBreakdown, topForms } from "../services/analytics.js";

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

    const { data, error } = await supabase
      .from("workspaces")
      .select("id, name, slug, logo_url, brand_color, plan, storage_used_bytes, storage_limit_bytes, created_at")
      .in("id", workspaceIds)
      .order("created_at", { ascending: false });
    if (error) throw new AppError(error.message, 500);

    res.json({ workspaces: data });
  })
);

workspacesRouter.post(
  "/",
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

    const { data: submissions, error } = await supabase
      .from("submissions")
      .select("submitted_at, form_id, status, review_status")
      .eq("workspace_id", workspaceId)
      .gte("submitted_at", since.toISOString());
    if (error) throw new AppError(error.message, 500);

    const { data: forms, error: formsError } = await supabase
      .from("forms")
      .select("id, title, status")
      .eq("workspace_id", workspaceId);
    if (formsError) throw new AppError(formsError.message, 500);

    const { daily, total_submissions, previous_period_total, currentRows } = bucketDaily(
      submissions ?? [],
      days,
      timeZone,
      now
    );
    const titlesById = new Map((forms ?? []).map((f) => [f.id, f.title]));

    res.json({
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

/** GET /api/workspaces/:id/members — list the workspace's team. */
workspacesRouter.get(
  "/:id/members",
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.params.id);
    await assertOwnerHasWorkspace(req.owner!.id, workspaceId);

    const { data, error } = await supabase
      .from("workspace_members")
      .select("id, role, invited_at, accepted_at, owner:owners(id, email, full_name, avatar_url)")
      .eq("workspace_id", workspaceId)
      .order("invited_at", { ascending: true });
    if (error) throw new AppError(error.message, 500);

    res.json({ members: data });
  })
);

const inviteSchema = z.object({ email: z.string().email() });

/**
 * POST /api/workspaces/:id/members — invite a teammate by email.
 * Only works for people who already have a Submitiv account (no email-invite
 * flow yet — if they don't exist, the response tells the owner to ask that
 * person to sign up first, then invite again).
 */
workspacesRouter.post(
  "/:id/members",
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.params.id);
    await assertIsWorkspaceOwnerRole(req.owner!.id, workspaceId);
    const body = inviteSchema.parse(req.body);

    const { data: invitee, error: lookupError } = await supabase
      .from("owners")
      .select("id")
      .eq("email", body.email.toLowerCase())
      .maybeSingle();
    if (lookupError) throw new AppError(lookupError.message, 500);
    if (!invitee) {
      throw new AppError("No Submitiv account found with that email yet. Ask them to sign up first, then invite them again.", 404);
    }

    const { data: member, error: insertError } = await supabase
      .from("workspace_members")
      .insert({ workspace_id: workspaceId, owner_id: invitee.id, role: "member", accepted_at: new Date().toISOString() })
      .select("id, role, invited_at, accepted_at, owner:owners(id, email, full_name, avatar_url)")
      .single();
    if (insertError) {
      if (insertError.code === "23505") {
        throw new AppError("That person is already a member of this workspace.", 409);
      }
      throw new AppError(insertError.message, 500);
    }

    res.status(201).json({ member });
  })
);

/** DELETE /api/workspaces/:id/members/:memberId — remove a teammate (can't remove the owner). */
workspacesRouter.delete(
  "/:id/members/:memberId",
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.params.id);
    const memberId = z.string().uuid().parse(req.params.memberId);
    await assertIsWorkspaceOwnerRole(req.owner!.id, workspaceId);

    const { data: member, error: fetchError } = await supabase
      .from("workspace_members")
      .select("role")
      .eq("id", memberId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (fetchError) throw new AppError(fetchError.message, 500);
    if (!member) throw new AppError("Not found", 404);
    if (member.role === "owner") throw new AppError("The workspace owner can't be removed.", 400);

    const { error: deleteError } = await supabase.from("workspace_members").delete().eq("id", memberId);
    if (deleteError) throw new AppError(deleteError.message, 500);

    res.json({ success: true });
  })
);
