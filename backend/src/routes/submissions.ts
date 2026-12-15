import { Router } from "express";
import { z } from "zod";
import { stringify } from "csv-stringify/sync";
import archiver from "archiver";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { supabase, createSignedUploadUrl, createSignedDownloadUrl, downloadFileBuffer, getStoredFileMetadata } from "../config/supabase.js";
import { AppError } from "../middleware/errorHandler.js";
import { assertFormIsOpen } from "../services/deadlineEngine.js";
import { receiptLimiter, reviewLimiter, submissionLimiter, trackingLimiter } from "../middleware/rateLimiter.js";
import { safeOriginalName } from "../utils/fileSafety.js";
import { neutralizeCsvRows } from "../utils/csvSafety.js";
import { isMissingTokenColumn, newSubmitterToken, submitterTokenMatches } from "../services/submitterToken.js";
import { sendSubmissionConfirmation, sendOwnerNewSubmissionNotice } from "../services/email.js";
import { prefEnabled } from "../services/settings.js";
import { assertCanReviewSubmission, assertOwnerHasWorkspace, getOwnedSubmission } from "../services/authorization.js";
import { REVIEW_STATUSES, mapReviewRpcError, parseIdempotencyKey, parseReviewInput } from "../services/review.js";
import {
  buildTrackingView,
  generateReferenceNumber,
  identityMatches,
  normalizeEmail,
  normalizeReference,
  normalizeRegistrationNumber,
  type IdentityMode,
} from "../services/tracking.js";

export const submissionsRouter = Router();

/** Resolves form_id -> workspace_id and verifies the caller's ownership before any of the /manage routes below touch its data. */
async function assertOwnerHasForm(ownerId: string, formId: string, adminOnly = false): Promise<void> {
  const { data: form, error } = await supabase.from("forms").select("workspace_id").eq("id", formId).maybeSingle();
  if (error) throw new AppError(error.message, 500);
  if (!form) throw new AppError("We could not find that.", 404);
  const role = await assertOwnerHasWorkspace(ownerId, form.workspace_id);
  if (adminOnly && role === "member") throw new AppError("Only workspace owner or admin can export submissions.", 403);
}

// The "identity" step of the two-phase submitter flow only ever collects
// these field types. Everything else (rich_text, file_upload, dropdown,
// checkbox, date, custom, etc.) belongs to the "workspace" step and is
// validated later, at finalize.
/** Public mutations need the submitter token, not just the UUID. */
function assertSubmitterToken(req: any, submission: any) {
  const presented = req.headers["x-submitter-token"];
  if (!submitterTokenMatches(submission?.submitter_token_hash, typeof presented === "string" ? presented : undefined))
    throw new AppError("We could not find that submission.", 404);
}
const DANGEROUS_EXTS = new Set(["html","htm","xhtml","svg","js","mjs","exe","bat","cmd","sh","php","jsp","asp","aspx","scr","lnk","msi","ps1","vbs","hta","jar","docm","xlsm","pptm","iso","xml"]);
const MIME_BY_EXT: Record<string,string> = {pdf:"application/pdf",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",txt:"text/plain",md:"text/markdown",csv:"text/csv",doc:"application/msword",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",ppt:"application/vnd.ms-powerpoint",pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",xls:"application/vnd.ms-excel",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",zip:"application/zip",mp3:"audio/mpeg",mp4:"video/mp4"};
/** Public values may only target this form's fields, bounded scalar/array. */
function cleanValues(values: Record<string, unknown>, fields: Array<{id:string}>) {
  const allowed = new Set(fields.map((f) => f.id));
  const entries = Object.entries(values);
  if (entries.length > 100) throw new AppError("Too many answers. Refresh the page and try again.", 422);
  for (const [id, v] of entries) {
    if (!allowed.has(id)) throw new AppError("That answer does not belong to this form. Refresh the page and try again.", 422);
    const ok = v === null || typeof v === "boolean" || typeof v === "number" ||
      (typeof v === "string" && v.length <= 50000) ||
      (Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === "string" && x.length <= 1000));
    if (!ok) throw new AppError("One answer is too large or in the wrong format.", 422);
  }
  return entries;
}
function hasAnswer(v: unknown) {
  return v !== undefined && v !== null && !(typeof v === "string" && !v.trim()) && !(Array.isArray(v) && v.length === 0);
}
async function assertStorageRoom(workspaceId: string, addBytes: number) {
  const { data } = await supabase.from("workspaces").select("storage_used_bytes, storage_limit_bytes, deleted_at").eq("id", workspaceId).maybeSingle();
  if ((data as any)?.deleted_at) throw new AppError("This submission link does not exist.", 404);
  const limit = Number((data as any)?.storage_limit_bytes ?? 0);
  if (limit > 0 && Number((data as any)?.storage_used_bytes ?? 0) + addBytes > limit)
    throw new AppError("This workspace has no storage room left. Tell the owner.", 413);
}
const IDENTITY_FIELD_TYPES = new Set(["full_name", "email", "matric_number", "employee_id", "phone"]);

const submitSchema = z.object({
  form_slug: z.string(),
  values: z.record(z.string(), z.unknown()),
  submitter_email: z.string().email().optional(),
  submitter_registration_number: z.string().min(1).max(64).optional(),
});

/**
 * POST /api/submissions — Step 2 of the submitter flow ("Continue" on the
 * identity screen). Creates the submission row from identity fields only.
 * No authentication. Deadline + duplicate checks happen here, server-side,
 * regardless of what the client's countdown UI displayed. Required-field
 * checking here is scoped to identity-type fields only — content fields
 * (rich text, file upload, custom, etc.) haven't been collected yet and are
 * validated at PATCH /:id/finalize instead.
 */
submissionsRouter.post(
  "/",
  submissionLimiter,
  asyncHandler(async (req, res) => {
    const body = submitSchema.parse(req.body);

    const { data: form, error: formError } = await supabase
      .from("forms")
      .select("id, workspace_id, title, category, status, opens_at, closes_at, allow_late, duplicate_policy, identity_mode, form_fields(id, label, is_required, field_type)")
      .eq("slug", body.form_slug)
      .single();

    if (formError || !form) throw new AppError("This submission link does not exist.", 404);
    await assertStorageRoom(form.workspace_id, 0);
    cleanValues(body.values, form.form_fields);

    // Layer 2 of 3 in the deadline engine (layer 1 is the GET the client
    // used to render the page; layer 3 is the DB constraint/trigger).
    assertFormIsOpen(form);

    for (const field of form.form_fields) {
      if (!IDENTITY_FIELD_TYPES.has(field.field_type)) continue;
      if (field.is_required && !hasAnswer(body.values[field.id])) {
        throw new AppError(`Please fill in: ${field.label}.`, 422);
      }
    }

    let dedupeKey: string | null = null;
    if (form.duplicate_policy !== "unlimited") {
      const targetType = form.duplicate_policy.replace("one_per_", "");
      const matchingField = form.form_fields.find((f) =>
        targetType === "matric" ? f.field_type === "matric_number" : targetType === "organization" ? f.field_type === "organization" : f.field_type.includes(targetType)
      );
      if (matchingField) {
        const raw = body.values[matchingField.id];
        dedupeKey = typeof raw === "string" ? (targetType === "matric" ? normalizeRegistrationNumber(raw) : raw.trim().toLowerCase().replace(/\s+/g, " ")) : null;
      }
    }

    if (form.duplicate_policy !== "unlimited" && !dedupeKey) {
      throw new AppError("Enter your identity so we can check one submission per person.", 422);
    }
    // Denormalize the submitter's name onto the row for fast receipt/dashboard
    // display, same pattern as submitter_email.
    const nameField = form.form_fields.find((f) => f.field_type === "full_name");
    const submitterName = nameField ? body.values[nameField.id] : undefined;

    // Tracking identity (lecturer's choice on the form): the email and/or
    // registration number the student will later type with their reference
    // to follow up. Values may arrive as first-class body fields or as
    // identity form fields (email / matric_number); both land in first-class
    // columns so tracking never has to dig through submission_values.
    const identityMode = ((form as any).identity_mode ?? "email_or_registration") as IdentityMode;
    const emailField = form.form_fields.find((f) => f.field_type === "email");
    const regField = form.form_fields.find((f) => f.field_type === "matric_number");
    const emailFromField = emailField && typeof body.values[emailField.id] === "string" ? (body.values[emailField.id] as string) : undefined;
    const regFromField = regField && typeof body.values[regField.id] === "string" ? (body.values[regField.id] as string) : undefined;
    if (body.submitter_email && emailFromField && normalizeEmail(body.submitter_email) !== normalizeEmail(emailFromField)) throw new AppError("Email does not match. Check and try again.", 422);
    if (body.submitter_registration_number && regFromField && normalizeRegistrationNumber(body.submitter_registration_number) !== normalizeRegistrationNumber(regFromField)) throw new AppError("Registration number does not match. Check and try again.", 422);
    const submitterEmail = normalizeEmail(body.submitter_email ?? emailFromField);
    // Stored as the student wrote it (trimmed); comparison normalizes.
    const registrationNumber = (body.submitter_registration_number ?? regFromField)?.trim().toUpperCase() || null;
    if (identityMode === "email" && !submitterEmail) {
      throw new AppError("Enter your email address — you will use it with your reference to track this submission.", 422);
    }
    if (identityMode === "registration" && !registrationNumber) {
      throw new AppError("Enter your registration number — you will use it with your reference to track this submission.", 422);
    }
    if (identityMode === "email_or_registration" && !submitterEmail && !registrationNumber) {
      throw new AppError("Enter your email or registration number — you will use it with your reference to track this submission.", 422);
    }

    // SUB-XXXX-XXXX, crypto-random, unambiguous alphabet. A reference
    // collision (astronomically unlikely) retries with a fresh reference;
    // a dedupe collision is the student's duplicate and stays a 409.
    let submission: any = null;
    let referenceNumber = "";
    const submitterToken = newSubmitterToken();
    let tokenStored = true;
    for (let attempt = 0; attempt < 5 && !submission; attempt++) {
      referenceNumber = generateReferenceNumber();
      const { data, error: subError } = await supabase
        .from("submissions")
        .insert({
          form_id: form.id,
          workspace_id: form.workspace_id,
          reference_number: referenceNumber,
          submitter_email: submitterEmail,
          submitter_registration_number: registrationNumber,
          submitter_name: typeof submitterName === "string" ? submitterName : null,
          dedupe_key: dedupeKey,
          ...(tokenStored ? { submitter_token_hash: submitterToken.hash } : {}),
          ip_address: req.ip,
          user_agent: req.headers["user-agent"],
        })
        .select()
        .single();
      if (!subError) {
        submission = data;
      } else if (tokenStored && isMissingTokenColumn(subError)) {
        tokenStored = false; attempt--; continue; // migration not applied yet
      } else if (subError.code === "23505" && /reference_number/.test(subError.message)) {
        continue;
      } else if (subError.code === "23505") {
        throw new AppError("A submission with your email or registration number is already recorded for this assignment.", 409);
      } else {
        throw new AppError(subError.message, 500);
      }
    }
    if (!submission) throw new AppError("Could not create your submission. Please try again.", 500);

    const valueRows = Object.entries(body.values).map(([field_id, value]) => ({
      submission_id: submission.id,
      field_id,
      value_text: typeof value === "string" ? value : null,
      value_json: typeof value === "string" ? null : value,
    }));
    if (valueRows.length > 0) {
      const { error: valuesError } = await supabase.from("submission_values").insert(valueRows);
      if (valuesError) throw new AppError(valuesError.message, 500);
    }

    // Confirmation/notification emails are sent at finalize (PATCH
    // /:id/finalize), not here — at this point the submitter has only
    // entered their identity, not actually finished submitting anything.

    res.status(201).json({
      submission_id: submission.id,
      reference_number: referenceNumber,
      submitter_token: tokenStored ? submitterToken.raw : null,
      submitted_at: submission.submitted_at,
    });
  })
);

const finalizeSchema = z.object({
  values: z.record(z.string(), z.unknown()),
});

/**
 * PATCH /api/submissions/:id/finalize — Step 4 of the submitter flow
 * ("Submit Assignment" in the workspace). Accepts the remaining (non-identity)
 * field values, re-checks the deadline (the submitter may have spent real
 * time in the workspace since Step 2), validates every required field across
 * the WHOLE form is now satisfied — including required file_upload fields,
 * checked via submission_files rather than `values` since files are
 * registered through the separate sign/register endpoints — then marks the
 * submission complete and sends the confirmation/owner-notification emails.
 *
 * Idempotent: calling this twice on an already-completed submission just
 * returns the existing result rather than erroring or double-emailing.
 */
submissionsRouter.patch(
  "/:id/finalize",
  submissionLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const body = finalizeSchema.parse(req.body);

    const { data: submission, error: subErr } = await supabase
      .from("submissions")
      .select(
        "*, forms(title, category, status, opens_at, closes_at, allow_late, form_fields(id, label, is_required, field_type), workspace:workspaces(name, owner:owners!owner_id(email, notification_prefs)))"
      )
      .eq("id", submissionId)
      .single();
    if (subErr || !submission) throw new AppError("We could not find that submission.", 404);
    assertSubmitterToken(req, submission);

    if (submission.status === "completed") {
      // Already finalized (e.g. a retried request) — return the same result
      // rather than re-validating, re-writing values, or re-sending emails.
      return res.json({
        submission_id: submission.id,
        reference_number: submission.reference_number,
        completed_at: submission.completed_at,
      });
    }

    const form = (submission as any).forms;
    await assertStorageRoom(submission.workspace_id, 0);
    cleanValues(body.values, form.form_fields);
    // Layer 2 of 3 again, at the actual moment of final submission — the
    // submitter may have sat in the workspace long enough for the deadline
    // to pass since Step 2.
    assertFormIsOpen(form);

    const { data: existingValues, error: existingValuesErr } = await supabase
      .from("submission_values")
      .select("field_id")
      .eq("submission_id", submissionId);
    if (existingValuesErr) throw new AppError(existingValuesErr.message, 500);
    const answeredFieldIds = new Set([...(existingValues ?? []).map((v) => v.field_id), ...Object.entries(body.values).filter(([,v]) => hasAnswer(v)).map(([k]) => k)]);

    const { data: files, error: filesErr } = await supabase
      .from("submission_files")
      .select("field_id")
      .eq("submission_id", submissionId);
    if (filesErr) throw new AppError(filesErr.message, 500);
    const fieldsWithFiles = new Set((files ?? []).map((f) => f.field_id).filter(Boolean));

    for (const field of form.form_fields as Array<{ id: string; label: string; is_required: boolean; field_type: string }>) {
      if (!field.is_required) continue;
      const satisfied = field.field_type === "file_upload" ? fieldsWithFiles.has(field.id) : answeredFieldIds.has(field.id);
      if (!satisfied) throw new AppError(`Please fill in: ${field.label}.`, 422);
    }

    const identityIds = new Set((form.form_fields as any[]).filter((f) => IDENTITY_FIELD_TYPES.has(f.field_type)).map((f) => f.id));
    const valueRows = Object.entries(body.values).filter(([field_id]) => !identityIds.has(field_id)).map(([field_id, value]) => ({
      submission_id: submissionId,
      field_id,
      value_text: typeof value === "string" ? value : null,
      value_json: typeof value === "string" ? null : value,
    }));
    if (valueRows.length > 0) {
      const { error: upsertError } = await supabase
        .from("submission_values")
        .upsert(valueRows, { onConflict: "submission_id,field_id" });
      if (upsertError) throw new AppError(upsertError.message, 500);
    }

    const completedAt = new Date().toISOString();
    const { data: won, error: updateErr } = await supabase
      .from("submissions")
      .update({ status: "completed", completed_at: completedAt })
      .eq("id", submissionId).neq("status", "completed").select("id").maybeSingle();
    if (updateErr) throw new AppError(updateErr.message, 500);
    if (!won) return res.json({ submission_id: submission.id, reference_number: submission.reference_number, completed_at: submission.completed_at });

    if (submission.submitter_email) {
      sendSubmissionConfirmation({
        to: submission.submitter_email,
        formTitle: form.title,
        referenceNumber: submission.reference_number,
        submittedAt: completedAt,
      }).catch((err) => console.error("[email] confirmation failed:", err));
    }
    const ownerEmail = form.workspace?.owner?.email;
    if (ownerEmail && prefEnabled(form.workspace?.owner?.notification_prefs, "new_submission_email")) {
      sendOwnerNewSubmissionNotice({
        to: ownerEmail,
        formTitle: form.title,
        referenceNumber: submission.reference_number,
        dashboardUrl: `${process.env.FRONTEND_URL}/dashboard/forms/${submission.form_id}`,
      }).catch((err) => console.error("[email] owner notice failed:", err));
    }

    res.json({
      submission_id: submission.id,
      reference_number: submission.reference_number,
      completed_at: completedAt,
    });
  })
);

const signUploadSchema = z.object({
  field_id: z.string().uuid(),
  filename: z.string().min(1).max(255),
  mime_type: z.string().min(1),
  size_bytes: z.number().int().positive(),
});

/**
 * POST /api/submissions/:id/files/sign
 * Public (no auth — submitters never authenticate), but tightly validated
 * against the parent form's upload rules before a signed URL is ever issued.
 */
submissionsRouter.post(
  "/:id/files/sign",
  submissionLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const body = signUploadSchema.parse(req.body);

    const { data: submission, error: subErr } = await supabase
      .from("submissions")
      .select("*, forms(category, status, opens_at, closes_at, allow_late, max_upload_size_mb, max_files, allowed_file_types)")
      .eq("id", submissionId)
      .single();
    if (subErr || !submission) throw new AppError("We could not find that submission.", 404);
    assertSubmitterToken(req, submission);

    const form = (submission as any).forms;
    if ((submission as any).status === "completed") throw new AppError("This submission is already complete. Files can no longer be added.", 409);
    assertFormIsOpen(form);
    const { data: uploadField } = await supabase.from("form_fields").select("id, field_type").eq("id", body.field_id).eq("form_id", submission.form_id).maybeSingle();
    if (!uploadField || uploadField.field_type !== "file_upload") throw new AppError("That upload does not belong to this form.", 422);
    await assertStorageRoom(submission.workspace_id, body.size_bytes);

    // Phase 3E-0: never let a client-supplied filename shape the storage
    // path. Strip any directory components so `../` or nested paths in the
    // filename cannot escape this submission's own folder.
    const safeFilename = body.filename.split(/[\\/]/).pop()?.trim() ?? "";
    // Phase 3E-1 (D7): never issue a path the register step would reject —
    // percent signs and control characters are banned from storage paths
    // so encoded-traversal sequences can never reach storage at all.
    if (
      !safeFilename ||
      safeFilename === "." ||
      safeFilename === ".." ||
      safeFilename.includes("%") ||
      /[\u0000-\u001f\u007f]/.test(safeFilename)
    ) {
      throw new AppError("That file name cannot be used. Rename the file simply, then choose it again.", 422);
    }

    const ext = safeFilename.split(".").pop()?.toLowerCase() ?? "";
    if (DANGEROUS_EXTS.has(ext) || !form.allowed_file_types.map((x:string)=>x.toLowerCase()).includes(ext)) {
      throw new AppError(`This file is a .${ext} file, which is not accepted here. Please choose an allowed file type.`, 422);
    }
    if (body.size_bytes > Math.min(form.max_upload_size_mb, 100) * 1024 * 1024) {
      throw new AppError(`This file is over the ${form.max_upload_size_mb}MB limit. Please choose a smaller file.`, 422);
    }

    const { count } = await supabase
      .from("submission_files")
      .select("id", { count: "exact", head: true })
      .eq("submission_id", submissionId);
    if ((count ?? 0) >= form.max_files) {
      throw new AppError(`This submission accepts at most ${form.max_files} files. Remove one before adding another.`, 422);
    }

    const path = `${submission.workspace_id}/${submission.form_id}/${submissionId}/${Date.now()}-${safeFilename}`;
    const signed = await createSignedUploadUrl(path);

    res.json({ signed_url: signed.signedUrl, token: signed.token, path });
  })
);

const registerFileSchema = z.object({
  field_id: z.string().uuid().optional(),
  path: z.string().min(1),
  original_name: z.string().min(1).max(255),
  // Accepted for backward compatibility with the existing client, but NEVER
  // trusted: size and MIME are derived from storage itself (Phase 3E-0).
  mime_type: z.string().min(1).optional(),
  size_bytes: z.number().int().positive().optional(),
});

/**
 * POST /api/submissions/:id/files — records file metadata after a successful
 * storage upload.
 *
 * Phase 3E-0 hardening. Previously this endpoint trusted the client's path
 * and size, so anyone holding a submission UUID could register a path
 * pointing at another workspace's file (later minted into a signed download
 * URL by the detail view) and inflate storage accounting at will. Now:
 *   - the deadline is re-checked, like every other submission mutation;
 *   - the path must live inside THIS submission's own server-issued folder
 *     ({workspace_id}/{form_id}/{submission_id}/...);
 *   - field_id, when given, must belong to this submission's form;
 *   - the object must actually exist in storage, and its real size/MIME
 *     (from storage metadata) replace the client's claims everywhere,
 *     including storage accounting;
 *   - max-files and max-size limits are re-validated against the real size;
 *   - re-registering the same path is idempotent (no double accounting).
 */
submissionsRouter.post(
  "/:id/files",
  submissionLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const body = registerFileSchema.parse(req.body);

    const { data: submission, error } = await supabase
      .from("submissions")
      .select(
        "*, forms(category, status, opens_at, closes_at, allow_late, max_upload_size_mb, max_files, allowed_file_types)"
      )
      .eq("id", submissionId)
      .single();
    if (error || !submission) throw new AppError("We could not find that submission.", 404);
    assertSubmitterToken(req, submission);

    const form = (submission as any).forms;
    if ((submission as any).status === "completed") throw new AppError("This submission is already complete. Files can no longer be added.", 409);
    assertFormIsOpen(form);

    // Ownership: the only legitimate paths are the ones this server issued
    // for this exact submission in the sign step.
    const expectedPrefix = `${submission.workspace_id}/${submission.form_id}/${submissionId}/`;
    const remainder = body.path.startsWith(expectedPrefix) ? body.path.slice(expectedPrefix.length) : "";
    // Phase 3E-1 (D7): explicitly reject percent-encoded sequences (%2e,
    // %2f, %5c...), control characters, and '.'/'..'/empty segments, so
    // how storage normalizes encoded keys can never matter — such paths
    // are refused here before any storage lookup. The live-storage probe
    // is still owed on staging; this closes the application layer fully.
    if (
      !remainder ||
      remainder.includes("\\") ||
      remainder.includes("%") ||
      /[\u0000-\u001f\u007f]/.test(remainder) ||
      remainder.split("/").some((seg) => seg === ".." || seg === "." || seg === "")
    ) {
      throw new AppError("That upload could not be completed. Please choose the file again.", 400);
    }

    if (body.field_id) {
      const { data: field, error: fieldError } = await supabase
        .from("form_fields")
        .select("id, field_type")
        .eq("id", body.field_id)
        .eq("form_id", submission.form_id)
        .maybeSingle();
      if (fieldError) throw new AppError(fieldError.message, 500);
      if (!field || field.field_type !== "file_upload") throw new AppError("That answer does not belong to this form. Refresh the page and try again.", 422);
    }

    // Idempotent retry: the same path already registered for this submission
    // returns the existing row without touching storage accounting again.
    const { data: existing, error: existingError } = await supabase
      .from("submission_files")
      .select("*")
      .eq("submission_id", submissionId)
      .eq("storage_path", body.path)
      .maybeSingle();
    if (existingError) throw new AppError(existingError.message, 500);
    if (existing) {
      return res.status(200).json({ file: existing });
    }

    const { count } = await supabase
      .from("submission_files")
      .select("id", { count: "exact", head: true })
      .eq("submission_id", submissionId);
    if ((count ?? 0) >= form.max_files) {
      throw new AppError(`This submission accepts at most ${form.max_files} files. Remove one before adding another.`, 422);
    }

    // Verify the object truly exists in storage and take its real metadata.
    const stored = await getStoredFileMetadata(body.path);
    if (!stored) {
      throw new AppError("Your file did not finish uploading. Please choose it and try again.", 404);
    }
    await assertStorageRoom(submission.workspace_id, stored.size);
    if (stored.size > Math.min(form.max_upload_size_mb, 100) * 1024 * 1024) {
      throw new AppError(`This file is over the ${form.max_upload_size_mb}MB limit. Please choose a smaller file.`, 422);
    }
    const ext = body.path.split(".").pop()?.toLowerCase() ?? "";
    if (DANGEROUS_EXTS.has(ext) || !form.allowed_file_types.map((x:string)=>x.toLowerCase()).includes(ext)) {
      throw new AppError(`This file is a .${ext} file, which is not accepted here. Please choose an allowed file type.`, 422);
    }

    // Phase 3E-1 (D6): count + insert + storage accounting now happen in
    // one database transaction (register_submission_file locks the
    // submission row), closing the concurrent-registration race where two
    // requests could both pass the count check above, and the window
    // where an insert succeeded but accounting failed. The pre-checks
    // above stay as fast, friendly failures; the function is authoritative
    // and repeats the path/field checks. A same-path race loser gets the
    // winner's row back with inserted=false -> 200, no double accounting.
    const { data: registered, error: registerError } = await supabase.rpc("register_submission_file", {
      p_submission_id: submissionId,
      p_field_id: body.field_id ?? null,
      p_storage_path: body.path,
      p_original_name: safeOriginalName(body.original_name, ext),
      p_mime_type: MIME_BY_EXT[ext] ?? "application/octet-stream",
      p_size_bytes: stored.size,
      p_max_files: form.max_files,
    });
    if (registerError) {
      if (registerError.message.includes("FILE_LIMIT_REACHED")) {
        throw new AppError(`This submission accepts at most ${form.max_files} files. Remove one before adding another.`, 422);
      }
      if (registerError.message.includes("FILE_INVALID_PATH")) {
        throw new AppError("That upload could not be completed. Please choose the file again.", 400);
      }
      if (registerError.message.includes("FILE_FIELD_MISMATCH")) {
        throw new AppError("That answer does not belong to this form. Refresh the page and try again.", 422);
      }
      if (registerError.message.includes("FILE_PATH_CONFLICT")) {
        throw new AppError("This file was already used in another submission.", 409);
      }
      throw new AppError(registerError.message, 500);
    }

    const result = registered as { file: Record<string, unknown>; inserted: boolean };
    res.status(result.inserted ? 201 : 200).json({ file: result.file });
  })
);

/** GET /api/submissions/:id/receipt — public receipt lookup, gated by reference number.
 *  Phase 3E-0: dedicated receiptLimiter on top of the global API limiter. */
submissionsRouter.get(
  "/:id/receipt",
  receiptLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const referenceNumber = z.string().parse(req.query.ref);

    const { data: submission, error } = await supabase
      .from("submissions")
      .select("id, status, reference_number, submitted_at, completed_at, submitter_email, submitter_registration_number, submitter_name, forms(title, identity_mode, workspace_id, workspace:workspaces(name))")
      .eq("id", submissionId)
      .eq("reference_number", referenceNumber)
      .single();

    if (error || !submission || (submission as any).status !== "completed") throw new AppError("We could not find this receipt.", 404);
    res.json({ receipt: submission });
  })
);


const trackSchema = z.object({
  reference: z.string().min(1).max(64),
  identity: z.string().min(1).max(254),
});

/**
 * POST /api/submissions/track — public follow-up (Sabeer's idea): reference
 * ID + the email or registration number used at submission, under the
 * lecturer's identity_mode. Works after the deadline/link expiry.
 * Anti-enumeration: wrong reference and wrong identity return the exact
 * same 404 body, and the response carries no ids, IP, files or other
 * students' data. Rate-limited per IP.
 */
submissionsRouter.post(
  "/track",
  trackingLimiter,
  asyncHandler(async (req, res) => {
    const body = trackSchema.parse(req.body);
    const notFound = () =>
      new AppError("We could not find a submission with that reference and identity. Check both and try again.", 404);
    const reference = normalizeReference(body.reference);
    if (!reference) throw notFound();

    const { data: submission, error } = await supabase
      .from("submissions")
      .select(
        "reference_number, status, submitted_at, completed_at, submitter_email, submitter_registration_number, review_status, review_feedback, reviewed_at, score, max_score, forms(title, course_code, course_title, closes_at, identity_mode, workspace:workspaces(name))"
      )
      .eq("reference_number", reference)
      .maybeSingle();
    if (error) throw new AppError(error.message, 500);
    if (!submission) throw notFound();

    const form = (submission as any).forms;
    const mode = (form?.identity_mode ?? "email_or_registration") as IdentityMode;
    const matches = identityMatches(mode, body.identity, {
      email: submission.submitter_email,
      registrationNumber: (submission as any).submitter_registration_number ?? null,
    });
    if (!matches) throw notFound();

    res.json({
      tracking: buildTrackingView({
        reference_number: submission.reference_number,
        status: submission.status,
        submitted_at: submission.submitted_at,
        completed_at: submission.completed_at,
        review_status: submission.review_status,
        review_feedback: submission.review_feedback,
        reviewed_at: submission.reviewed_at,
        score: (submission as any).score ?? null,
        max_score: (submission as any).max_score ?? null,
        form_title: form?.title ?? "",
        course_code: form?.course_code ?? null,
        course_title: form?.course_title ?? null,
        closes_at: form?.closes_at ?? "",
        workspace_name: form?.workspace?.name ?? null,
      }),
    });
  })
);

/**
 * GET /api/submissions/manage?form_id=... — owner-authenticated dashboard
 * listing with search/sort/pagination. Phase 3E-1 adds the review filter:
 * review_status=pending|reviewed|needs_correction|rejected|legacy, where
 * "legacy" is the pre-review-era NULL rows (excluded from every named
 * state, shown under All). review_counts are form-wide (search does not
 * narrow them) so the filter chips always show true queue sizes.
 */
submissionsRouter.get(
  "/manage",
  requireAuth,
  asyncHandler(async (req, res) => {
    const formId = z.string().uuid().parse(req.query.form_id);
    await assertOwnerHasForm(req.owner!.id, formId);

    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0,120).replace(/[%_,()\\"]/g, "") : undefined;
    const sort = (req.query.sort as string) === "asc" ? true : false;
    const page = Math.min(10000, Math.max(1, Math.floor(Number(req.query.page ?? 1)) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.page_size ?? 50)) || 50));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const reviewFilter =
      req.query.review_status === undefined
        ? undefined
        : z.enum([...REVIEW_STATUSES, "legacy"]).parse(req.query.review_status);

    let query = supabase
      .from("submissions")
      .select("id, reference_number, submitter_email, submitter_registration_number, submitter_name, status, review_status, score, max_score, reviewed_at, submitted_at", {
        count: "exact",
      })
      .eq("form_id", formId)
      .order("submitted_at", { ascending: sort })
      .range(from, to);
    if (reviewFilter === "legacy") {
      query = query.is("review_status", null);
    } else if (reviewFilter === "pending") {
      // The pending queue is actionable work only: finished submissions
      // waiting for a decision. Identity-only rows are still 'pending'
      // in the database but cannot be reviewed yet.
      query = query.eq("review_status", "pending").eq("status", "completed");
    } else if (reviewFilter) {
      query = query.eq("review_status", reviewFilter);
    }
    if (search) {
      query = query.or(`reference_number.ilike.%${search}%,submitter_email.ilike.%${search}%`);
    }
    const { data, error, count } = await query;
    if (error) throw new AppError(error.message, 500);

    const countFor = async (state: string) => {
      let countQuery = supabase
        .from("submissions")
        .select("id", { count: "exact", head: true })
        .eq("form_id", formId);
      if (state === "legacy") {
        countQuery = countQuery.is("review_status", null);
      } else if (state === "pending") {
        countQuery = countQuery.eq("review_status", "pending").eq("status", "completed");
      } else {
        countQuery = countQuery.eq("review_status", state);
      }
      const { count: stateCount, error: countError } = await countQuery;
      if (countError) throw new AppError(countError.message, 500);
      return stateCount ?? 0;
    };
    const { count: allCount, error: allCountError } = await supabase
      .from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("form_id", formId);
    if (allCountError) throw new AppError(allCountError.message, 500);
    const [pending, reviewed, needsCorrection, rejected, legacy] = await Promise.all([
      countFor("pending"),
      countFor("reviewed"),
      countFor("needs_correction"),
      countFor("rejected"),
      countFor("legacy"),
    ]);

    res.json({
      submissions: data,
      page,
      page_size: pageSize,
      total: count ?? 0,
      review_counts: {
        pending,
        reviewed,
        needs_correction: needsCorrection,
        rejected,
        legacy,
        all: allCount ?? 0,
      },
    });
  })
);

/** GET /api/submissions/manage/export?form_id=...&format=csv
 *  Streamed in pages of 500 so a huge form never loads every submission
 *  and answer into memory at once. */
submissionsRouter.get(
  "/manage/export",
  requireAuth,
  asyncHandler(async (req, res) => {
    const formId = z.string().uuid().parse(req.query.form_id);
    await assertOwnerHasForm(req.owner!.id, formId, true);
    const { data: fields, error: fieldsError } = await supabase
      .from("form_fields").select("id, label, position").eq("form_id", formId)
      .order("position", { ascending: true });
    if (fieldsError) throw new AppError(fieldsError.message, 500);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="submissions-${formId}.csv"`);
    const header = ["Reference Number", "Name", "Email", "Status", "Submitted At", ...(fields ?? []).map((f) => f.label)];
    res.write("\uFEFF" + stringify(neutralizeCsvRows([header])));
    const PAGE = 500;
    for (let offset = 0; ; offset += PAGE) {
      const { data: submissions, error } = await supabase
        .from("submissions")
        .select("id, reference_number, submitter_email, submitter_name, submitted_at, status, submission_values(field_id, value_text, value_json)")
        .eq("form_id", formId).order("submitted_at", { ascending: false })
        .order("id", { ascending: true }).range(offset, offset + PAGE - 1);
      if (error) { res.destroy(new Error(error.message)); return; }
      const rows = (submissions ?? []).map((sub: any) => {
        const valueByField = new Map((sub.submission_values ?? []).map((v: any) => [v.field_id, v.value_text ?? JSON.stringify(v.value_json)]));
        return [sub.reference_number, sub.submitter_name ?? "", sub.submitter_email ?? "", sub.status,
          new Date(sub.submitted_at).toISOString(), ...(fields ?? []).map((f) => valueByField.get(f.id) ?? "")];
      });
      if (rows.length) res.write(stringify(neutralizeCsvRows(rows)));
      if (!submissions || submissions.length < PAGE) break;
    }
    res.end();
  })
);

/** GET /api/submissions/manage/export-zip?form_id=... — bundles every uploaded
 *  file, paging file rows (100 at a time) into the streaming archive. */
submissionsRouter.get(
  "/manage/export-zip",
  requireAuth,
  asyncHandler(async (req, res) => {
    const formId = z.string().uuid().parse(req.query.form_id);
    await assertOwnerHasForm(req.owner!.id, formId, true);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="submissions-${formId}-files.zip"`);
    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("error", (err) => { console.error("[zip-export] archiver error:", err); res.destroy(err); });
    archive.pipe(res);
    const PAGE = 100; const seenEntries = new Set<string>();
    for (let offset = 0; ; offset += PAGE) {
      const { data: files, error } = await supabase
        .from("submission_files")
        .select("storage_path, original_name, submission:submissions!inner(form_id, reference_number)")
        .eq("submission.form_id", formId).order("storage_path", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) { archive.destroy(); res.destroy(new Error(error.message)); return; }
      for (const file of files ?? []) {
        try {
          const buffer = await downloadFileBuffer(file.storage_path);
          const ref = String((file as any).submission?.reference_number ?? "unknown").replace(/[^A-Za-z0-9_-]/g, "");
          const ext = file.storage_path.split(".").pop()?.toLowerCase() ?? "bin";
          let entry = `${ref}/${safeOriginalName(file.original_name, ext)}`;
          let n = 2; while (seenEntries.has(entry)) entry = `${ref}/${safeOriginalName(file.original_name, ext).replace(/\.[^.]+$/, `-${n++}.${ext}`)}`;
          seenEntries.add(entry);
          archive.append(buffer, { name: entry });
        } catch (err) {
          console.error("[zip-export] skipping unreadable file:", file.storage_path, err);
        }
      }
      if (!files || files.length < PAGE) break;
    }
    await archive.finalize();
  })
);

/** GET /api/submissions/manage/:id — full detail: field values + files.
 *  Registered AFTER the literal /manage/export routes above so Express
 *  doesn't swallow them into this :id parameter first. */
submissionsRouter.get(
  "/manage/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const owned = await getOwnedSubmission(req.owner!.id, submissionId);

    const { data: submission, error } = await supabase
      .from("submissions")
      .select(
        "id, reference_number, submitter_email, submitter_registration_number, status, review_status, review_feedback, score, max_score, reviewed_by, reviewed_at, submitted_at, ip_address, form:forms(id, title, form_fields(id, label, field_type, position))"
      )
      .eq("id", submissionId)
      .single();
    if (error || !submission) throw new AppError("We could not find that submission.", 404);

    // Phase 3E-1: review history from the audit log (newest first).
    // Workspace-scoped as well as submission-scoped, matching the
    // ownership check getOwnedSubmission already performed.
    const { data: reviewHistory, error: historyError } = await supabase
      .from("audit_logs")
      .select("id, action, actor_id, metadata, created_at")
      .eq("workspace_id", owned.workspace_id)
      .eq("metadata->>submission_id", submissionId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (historyError) throw new AppError(historyError.message, 500);

    const { data: values, error: valuesError } = await supabase
      .from("submission_values")
      .select("field_id, value_text, value_json")
      .eq("submission_id", submissionId);
    if (valuesError) throw new AppError(valuesError.message, 500);

    const { data: files, error: filesError } = await supabase
      .from("submission_files")
      .select("id, field_id, original_name, mime_type, size_bytes, storage_path, created_at")
      .eq("submission_id", submissionId);
    if (filesError) throw new AppError(filesError.message, 500);

    // storage_path never leaves the server: the client only gets a
    // short-lived signed URL (300s), refreshed via the file-url route below.
    const filesWithUrls = await Promise.all(
      (files ?? []).map(async ({ storage_path, ...f }) => ({
        ...f,
        download_url: await createSignedDownloadUrl(storage_path),
      }))
    );

    res.json({ submission, values, files: filesWithUrls, review_history: reviewHistory ?? [] });
  })
);

/** GET /api/submissions/manage/:id/files/:fileId/url — fresh signed URL.
 *  Signed URLs expire after 300s; the file viewer calls this when a preview
 *  fetch fails on an expired link instead of forcing a page reload. Same
 *  ownership gate as the detail route, and the file must belong to this
 *  submission, so a reviewer can never mint a URL for another workspace's
 *  file by guessing ids. */
submissionsRouter.get(
  "/manage/:id/files/:fileId/url",
  requireAuth,
  reviewLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const fileId = z.string().uuid().parse(req.params.fileId);
    await getOwnedSubmission(req.owner!.id, submissionId);

    const { data: file, error } = await supabase
      .from("submission_files")
      .select("storage_path")
      .eq("id", fileId)
      .eq("submission_id", submissionId)
      .maybeSingle();
    if (error || !file) throw new AppError("We could not find that file.", 404);

    res.json({ download_url: await createSignedDownloadUrl(file.storage_path) });
  })
);

/**
 * PATCH /api/submissions/manage/:id/review — Phase 3E-1 review action.
 *
 * Trust boundary: Firebase proves who the caller is (requireAuth), then
 * assertCanReviewSubmission checks the workspace_members role in Postgres
 * (D1: owner/admin only; plain members 403, strangers 404). The decision
 * itself runs in ONE database transaction via apply_review — transition +
 * audit row + notification outbox job commit together or not at all, and
 * the function repeats the role check inside the transaction.
 *
 * Feedback is required for rejected and needs_correction (D3), validated
 * here for a clean 422 and again in the function. Legacy NULL submissions
 * review directly to an outcome (D2). An Idempotency-Key header makes a
 * double-tap/retry return the original result without a second audit row
 * or email; a genuinely second review gets 409.
 * Rate limit: reviewLimiter, 120 requests/min/IP, on top of the global
 * API limiter.
 */
submissionsRouter.patch(
  "/manage/:id/review",
  requireAuth,
  reviewLimiter,
  asyncHandler(async (req, res) => {
    const submissionId = z.string().uuid().parse(req.params.id);
    const input = parseReviewInput(req.body);
    const idempotencyKey = parseIdempotencyKey(req.headers["idempotency-key"]);

    await assertCanReviewSubmission(req.owner!.id, submissionId);

    const { data, error } = await supabase.rpc("apply_review", {
      p_submission_id: submissionId,
      p_reviewer_id: req.owner!.id,
      p_outcome: input.outcome,
      p_feedback: input.feedback,
      p_idempotency_key: idempotencyKey,
      p_score: input.score,
      p_max_score: input.maxScore,
    });
    if (error) throw mapReviewRpcError(error.message);

    res.json(data);
  })
);
