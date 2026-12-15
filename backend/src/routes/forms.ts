import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { supabase } from "../config/supabase.js";
import { AppError } from "../middleware/errorHandler.js";
import { getDeadlineState } from "../services/deadlineEngine.js";
import { validateCategoryRules } from "../services/categoryRules.js";
import { assertOwnerHasWorkspace, assertWorkspaceRole, getOwnedForm } from "../services/authorization.js";
import { publicReadLimiter } from "../middleware/rateLimiter.js";

export const formsRouter = Router();

import { buildFormSlug } from "../services/slug.js";

const fieldSchema = z.object({
  field_type: z.enum([
    "full_name", "email", "phone", "matric_number", "employee_id",
    "department", "course", "organization", "level", "rich_text",
    "file_upload", "short_text", "long_text", "number", "date",
    "checkbox", "radio", "dropdown", "url", "custom",
  ]),
  label: z.string().min(1).max(120),
  placeholder: z.string().max(200).optional(),
  help_text: z.string().max(400).optional(),
  description: z.string().max(400).optional(),
  is_required: z.boolean().default(false),
  validation: z.record(z.string(), z.unknown()).optional(),
  options: z.array(z.string().max(200)).max(100).optional(),
  position: z.number().int().nonnegative(),
});

const createFormSchema = z.object({
  workspace_id: z.string().uuid(),
  title: z.string().min(2).max(150),
  course_code: z.string().max(30).optional(),
  course_title: z.string().max(120).optional(),
  description: z.string().max(2000).optional(),
  instructions: z.string().max(4000).optional(),
  opens_at: z.string().datetime().nullable().optional(),
  category: z.enum(["assignment","project_review","job","grant","event","customer","general"]).default("general"),
  closes_at: z.string().datetime().nullable().optional(),
  allow_late: z.boolean().default(false),
  status: z.enum(["draft","live"]).default("live"),
  timezone: z.string().default("UTC"),
  max_upload_size_mb: z.number().int().positive().max(100).default(50),
  max_files: z.number().int().positive().max(20).default(5),
  allowed_file_types: z.array(z.string().regex(/^[a-z0-9]{1,10}$/)).max(20).default(["pdf", "docx", "pptx", "zip", "jpg", "png"]).refine((types) => !types.some((t) => ["html","htm","svg","js","mjs","exe","bat","cmd","sh","php","jsp","asp","aspx"].includes(t)), "That file type cannot be accepted for safety."),
  duplicate_policy: z
    .enum(["unlimited", "one_per_email", "one_per_matric", "one_per_employee_id", "one_per_phone", "one_per_organization"])
    .default("unlimited"),
  // Lecturer's choice: how students identify themselves and later track
  // their submission (reference + this identity).
  identity_mode: z.enum(["email", "registration", "email_or_registration"]).default("email_or_registration"),
  confirmation_message: z.string().max(500).optional(),
  fields: z.array(fieldSchema).min(1).max(100),
});

// ---- Owner-authenticated routes ----
formsRouter.use("/manage", requireAuth);

formsRouter.post(
  "/manage",
  asyncHandler(async (req, res) => {
    const body = createFormSchema.parse(req.body);
    validateCategoryRules(body);
    // Verify the caller actually belongs to the workspace they're creating
    // a form in — without this, any authenticated owner could pass any
    // workspace_id and create forms inside a stranger's workspace.
    await assertWorkspaceRole(req.owner!.id, body.workspace_id, ["owner","admin"], "Members can view and review. Ask an owner or admin to publish.");

    let slug = buildFormSlug(body.course_code);

    // Slug is UNIQUE in the database; on the rare collision, regenerate
    // and retry instead of failing the lecturer's create.
    let form: { id: string } | null = null;
    let formError: { message: string; code?: string } | null = null;
    for (let attempt = 0; attempt < 5 && !form; attempt++) {
      if (attempt > 0) slug = buildFormSlug(body.course_code);
      const result = await supabase
      .from("forms")
      .insert({
        workspace_id: body.workspace_id,
        title: body.title,
        course_code: body.course_code?.trim() || null,
        course_title: body.course_title?.trim() || null,
        description: body.description,
        instructions: body.instructions,
        slug,
        opens_at: body.opens_at ?? null,
        category: body.category,
        closes_at: body.closes_at ?? null,
        allow_late: body.category === "assignment" ? false : body.allow_late,
        timezone: body.timezone,
        max_upload_size_mb: body.max_upload_size_mb,
        max_files: body.max_files,
        allowed_file_types: body.allowed_file_types,
        duplicate_policy: body.duplicate_policy,
        identity_mode: body.identity_mode,
        confirmation_message: body.confirmation_message,
        status: body.status,
      })
      .select()
      .single();
      form = result.data;
      formError = result.error;
      if (formError && formError.code !== "23505") break;
    }
    if (formError || !form) throw new AppError(formError?.message ?? "Could not create form", 500);

    const fieldsToInsert = body.fields.map((f) => ({ ...f, form_id: form.id }));
    const { error: fieldsError } = await supabase.from("form_fields").insert(fieldsToInsert);
    if (fieldsError) {
      // No half-created form: remove it if its fields could not be saved.
      await supabase.from("forms").delete().eq("id", form.id);
      throw new AppError(fieldsError.message, 500);
    }

    res.status(201).json({ form, submission_url: `${process.env.FRONTEND_URL}/s/${slug}` });
  })
);

/** GET /api/forms/manage?workspace_id=... — list forms owned by the caller's workspace. */
formsRouter.get(
  "/manage",
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.query.workspace_id);
    await assertOwnerHasWorkspace(req.owner!.id, workspaceId);

    const { data, error } = await supabase
      .from("forms")
      .select("id, title, category, course_code, course_title, description, instructions, slug, status, closes_at, allow_late, timezone, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (error) throw new AppError(error.message, 500);

    res.json({ forms: data });
  })
);

formsRouter.get(
  "/manage/:id",
  asyncHandler(async (req, res) => {
    const formId = z.string().uuid().parse(req.params.id);
    // getOwnedForm verifies workspace membership; the follow-up query below
    // re-fetches with the fields relation included.
    await getOwnedForm(req.owner!.id, formId);

    const { data, error } = await supabase
      .from("forms")
      .select("*, form_fields ( id, field_type, label, placeholder, help_text, description, is_required, validation, options, position )")
      .eq("id", formId)
      .order("position", { referencedTable: "form_fields", ascending: true })
      .single();
    if (error) throw new AppError("We could not find that.", 404);

    res.json({ form: data });
  })
);

const updateFormSchema = createFormSchema.partial().extend({
  status: z.enum(["draft", "live", "closed", "archived"]).optional(),
  fields: z.array(fieldSchema).min(1).max(100).optional(),
});

formsRouter.patch(
  "/manage/:id",
  asyncHandler(async (req, res) => {
    const formId = z.string().uuid().parse(req.params.id);
    const existingForm = await getOwnedForm(req.owner!.id, formId);
    await assertWorkspaceRole(req.owner!.id, existingForm.workspace_id, ["owner","admin"], "Members can view and review. Ask an owner or admin to publish.");

    const body = updateFormSchema.parse(req.body);
    validateCategoryRules({
      category: body.category ?? (existingForm as any).category ?? "general",
      closes_at: body.closes_at !== undefined ? body.closes_at : (existingForm as any).closes_at,
      allow_late: body.allow_late ?? (existingForm as any).allow_late ?? false,
      duplicate_policy: body.duplicate_policy ?? (existingForm as any).duplicate_policy,
    });
    if ((body.category ?? (existingForm as any).category) === "assignment") body.allow_late = false;
    const { fields, workspace_id, ...formPatch } = body;

    if (Object.keys(formPatch).length > 0) {
      const { error } = await supabase.from("forms").update(formPatch).eq("id", formId);
      if (error) throw new AppError(error.message, 500);
    }

    if (fields) {
      // One transaction in Postgres (replace_form_fields): preserves field
      // ids by position so answers/files are never cascade-deleted, and
      // refuses removing/retyping a field that already has answers.
      const { error: rpcError } = await supabase.rpc("replace_form_fields", {
        p_form_id: formId,
        p_fields: fields,
      });
      if (rpcError) {
        if (/FORM_FIELD_IN_USE/.test(rpcError.message))
          throw new AppError("A field with answers cannot be removed or changed to another type. Create a new form for that change.", 409);
        if (!/replace_form_fields|PGRST202|function/.test(rpcError.message))
          throw new AppError(rpcError.message, 500);
        // Migration not applied yet: safe fallback — never delete fields
        // once submissions exist (that would cascade-delete answers).
        const { count } = await supabase.from("submissions")
          .select("id", { count: "exact", head: true }).eq("form_id", formId);
        if ((count ?? 0) > 0)
          throw new AppError("Fields cannot be changed after submissions arrive yet. Create a new form for that change.", 409);
        const { error: delError } = await supabase.from("form_fields").delete().eq("form_id", formId);
        if (delError) throw new AppError(delError.message, 500);
        const { error: insError } = await supabase.from("form_fields")
          .insert(fields.map((f) => ({ ...f, form_id: formId })));
        if (insError) throw new AppError(insError.message, 500);
      }
    }

    res.json({ success: true });
  })
);

// ---- Public route: submitter-facing, no auth ----
// Uses the service-role client directly (read-only, non-sensitive fields
// only) — submitters never authenticate, so there's no owner to check
// against; the only gate here is the form's own deadline state.
formsRouter.get(
  "/:slug",
  publicReadLimiter,
  asyncHandler(async (req, res) => {
    const { data: form, error } = await supabase
      .from("forms")
      .select(`
        id, title, category, course_code, course_title, description, instructions, cover_image_url, status,
        opens_at, closes_at, allow_late, timezone, identity_mode, max_upload_size_mb, max_files,
        allowed_file_types, confirmation_message,
        workspace:workspaces ( name, logo_url, brand_color, deleted_at ),
        form_fields ( id, field_type, label, placeholder, help_text, description, is_required, options, position )
      `)
      .eq("slug", req.params.slug)
      .single();

    if (error || !form || (form as any).workspace?.deleted_at || form.status === "draft" || form.status === "archived") throw new AppError("This submission link does not exist.", 404);

    const deadline = getDeadlineState(form);
    res.json({ form, deadline });
  })
);
