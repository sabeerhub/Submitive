import { Router } from "express";
import { z } from "zod";
import { requireFirebaseAuth, requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { supabase } from "../config/supabase.js";
import { AppError } from "../middleware/errorHandler.js";
import { getOwnerWorkspaceIds } from "../services/authorization.js";
import { authLimiter, passwordResetIpLimiter, passwordResetEmailLimiter } from "../middleware/rateLimiter.js";
import { normalizeNotificationPrefs } from "../services/settings.js";
import { processPasswordReset, FORGOT_PASSWORD_MESSAGE } from "../services/passwordReset.js";
import { resolveMonitorRole, landingPathForRole } from "../services/monitor.js";

export const authRouter = Router();

const bootstrapSchema = z.object({
  full_name: z.string().min(1).max(120).optional(),
  avatar_url: z.string().url().optional(),
});

/**
 * POST /api/auth/bootstrap
 * Called once, right after a Workspace Owner signs up (email/password or
 * Google) in Firebase. Idempotent: if an `owners` row already exists for
 * this firebase_uid, it's returned as-is rather than duplicated.
 */
authRouter.post(
  "/bootstrap",
  authLimiter,
  requireFirebaseAuth,
  asyncHandler(async (req, res) => {
    const body = bootstrapSchema.parse(req.body ?? {});
    const { uid, email, name } = req.firebaseUser!;

    const { data: existing } = await supabase
      .from("owners")
      .select("id, firebase_uid, email, full_name, avatar_url, created_at")
      .eq("firebase_uid", uid)
      .maybeSingle();

    if (existing) {
      if (email && existing.email.toLowerCase() !== email.toLowerCase() && req.firebaseUser!.emailVerified) {
        const { data: updated } = await supabase.from("owners").update({ email }).eq("id", existing.id)
          .select("id, firebase_uid, email, full_name, avatar_url, created_at").maybeSingle();
        if (updated) return res.json({ owner: updated, created: false });
      }
      return res.json({ owner: existing, created: false });
    }

    const { data: created, error } = await supabase
      .from("owners")
      .insert({
        firebase_uid: uid,
        email,
        full_name: body.full_name ?? name ?? null,
        avatar_url: body.avatar_url ?? null,
      })
      .select("id, firebase_uid, email, full_name, avatar_url, created_at")
      .single();

    if (error) {
      // Another concurrent bootstrap call (StrictMode double-invoke, a
      // retried request, two tabs) may have won the insert race — that's
      // fine, just return the row it created instead of erroring.
      if (error.code === "23505") {
        const { data: raceWinner, error: refetchError } = await supabase
          .from("owners")
          .select("id, firebase_uid, email, full_name, avatar_url, created_at")
          .eq("firebase_uid", uid)
          .single();
        if (!refetchError && raceWinner) {
          return res.json({ owner: raceWinner, created: false });
        }
      }
      throw new AppError(error.message, 500);
    }

    res.status(201).json({ owner: created, created: true });
  })
);

/** Staff landing path decided server-side; normal users only ever see their own path. */
async function homePath(email: string, emailVerified = false): Promise<string> {
  try {
    const { data } = await supabase.from("monitor_roles").select("role").eq("email", email.toLowerCase()).maybeSingle();
    return landingPathForRole(resolveMonitorRole(email, data?.role ?? null, process.env, emailVerified));
  } catch {
    return landingPathForRole(resolveMonitorRole(email, null, process.env, emailVerified));
  }
}

/** GET /api/auth/me — current owner profile plus workspace memberships. */
authRouter.get(
  "/me",
  authLimiter,
  requireAuth,
  asyncHandler(async (req, res) => {
    const { data: me } = await supabase.from("owners")
      .select("id, firebase_uid, email, full_name, avatar_url, notification_prefs, created_at")
      .eq("id", req.owner!.id).maybeSingle();
    const owner = me ? { ...me, notification_prefs: normalizeNotificationPrefs(me.notification_prefs) } : req.owner;
    const workspaceIds = await getOwnerWorkspaceIds(req.owner!.id);
    if (workspaceIds.length === 0) {
      return res.json({ owner, workspaces: [], home_path: await homePath(req.owner!.email, req.owner!.emailVerified) });
    }

    const { data: memberships } = await supabase
      .from("workspace_members").select("workspace_id, role").eq("owner_id", req.owner!.id);
    const roleByWorkspace = new Map((memberships ?? []).map((m) => [m.workspace_id, m.role]));
    const { data, error } = await supabase
      .from("workspaces")
      .select("id, name, slug, logo_url, brand_color, plan, storage_used_bytes, storage_limit_bytes")
      .in("id", workspaceIds).is("deleted_at", null)
      .order("created_at", { ascending: true });
    if (error) throw new AppError(error.message, 500);

    res.json({ owner, workspaces: (data ?? []).map((w) => ({ ...w, role: roleByWorkspace.get(w.id) ?? "member" })), home_path: await homePath(req.owner!.email, req.owner!.emailVerified) });
  })
);

const profileSchema = z.object({ full_name: z.string().trim().min(1, "Enter your name.").max(120) });

/** PATCH /api/auth/profile — update display name (email is Firebase identity). */
authRouter.patch("/profile", authLimiter, requireAuth, asyncHandler(async (req, res) => {
  const body = profileSchema.parse(req.body);
  const { data, error } = await supabase.from("owners")
    .update({ full_name: body.full_name, updated_at: new Date().toISOString() })
    .eq("id", req.owner!.id)
    .select("id, firebase_uid, email, full_name, avatar_url, notification_prefs, created_at").single();
  if (error) throw new AppError(error.message, 500);
  res.json({ owner: { ...data, notification_prefs: normalizeNotificationPrefs(data.notification_prefs) } });
}));

const prefsSchema = z.object({
  new_submission_email: z.boolean(),
  deadline_email: z.boolean(),
  team_invite_email: z.boolean(),
});

/** PATCH /api/auth/notifications — email preferences, enforced at send time. */
authRouter.patch("/notifications", authLimiter, requireAuth, asyncHandler(async (req, res) => {
  const body = prefsSchema.parse(req.body);
  const { data, error } = await supabase.from("owners")
    .update({ notification_prefs: body, updated_at: new Date().toISOString() })
    .eq("id", req.owner!.id).select("notification_prefs").single();
  if (error) throw new AppError(error.message, 500);
  res.json({ notification_prefs: normalizeNotificationPrefs(data.notification_prefs) });
}));

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(254),
});

/**
 * POST /api/auth/forgot-password — public, anti-enumeration.
 * Always answers the same generic message for any well-formed email,
 * whether or not an account exists, and does the link generation +
 * email send in the background so response timing reveals nothing.
 * The reset link is emailed via Resend in the locked email design;
 * Firebase's own template is never used. Rate-limited per IP and
 * per email address before any account lookup.
 */
authRouter.post(
  "/forgot-password",
  passwordResetIpLimiter,
  passwordResetEmailLimiter,
  asyncHandler(async (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body ?? {});
    if (parsed.success) {
      void processPasswordReset(parsed.data.email);
    }
    res.json({ message: FORGOT_PASSWORD_MESSAGE });
  })
);
