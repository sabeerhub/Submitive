import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { UploadCloud, ArrowLeft, ArrowRight, Search } from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/TextField.js";
import { RichTextEditor } from "../components/ui/RichTextEditor.js";
import { FileDropzone } from "../components/ui/FileDropzone.js";
import { Badge } from "../components/ui/Badge.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { useCountdown } from "../hooks/useCountdown.js";
import { api } from "../lib/api.js";
import { ApiError, friendlyError, isRetryable } from "../lib/errors.js";
import { StatePage, InlineError } from "../components/StatePage.js";
import { ClockCharacter } from "../components/ui/ClockCharacter.js";
import { Link } from "react-router-dom";
import { uploadFileToSignedUrl } from "../lib/storage.js";
import { IDENTITY_FIELD_TYPES } from "../types/domain.js";
import type { FormDetail } from "../types/domain.js";

interface FormResponse {
  form: FormDetail & { workspace: { name: string; logo_url: string | null; brand_color: string } };
  deadline: { isOpen: boolean; reason?: string };
}

type Step = "identity" | "workspace";

interface SubmissionSession {
  submissionId: string;
  referenceNumber: string;
  submitterToken?: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function PublicSubmission() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<FormResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [duplicate, setDuplicate] = useState(false);
  const [step, setStep] = useState<Step>("identity");
  const [values, setValues] = useState<Record<string, string | string[]>>({});
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const uploadStageRef = useRef<string | null>(null);
  const [serverError, setServerError] = useState<{ message: string; retry: boolean } | null>(null);
  const [session, setSession] = useState<SubmissionSession | null>(null);
  // Tracking identity collected outside form fields when the lecturer's
  // identity_mode needs an email/reg number the form itself doesn't ask for.
  const [extraIdentity, setExtraIdentity] = useState({ email: "", registrationNumber: "" });

  const loadForm = () => {
    if (!slug) return;
    setLoadError(null);
    api
      .get<FormResponse>(`/forms/${slug}`)
      .then(setData)
      .catch((err) => {
        // A wrong link and a lost connection are different problems with
        // different next steps — never show "doesn't exist" for offline.
        if (err instanceof ApiError && err.kind === "not_found") setNotFound(true);
        else setLoadError(err);
      });
  };

  useEffect(loadForm, [slug]);

  // Restore an in-progress session (identity already saved) if the submitter
  // refreshes or briefly navigates away — the whole point of persisting this
  // is that they should never have to re-enter their identity.
  useEffect(() => {
    if (!slug) return;
    try {
      const raw = sessionStorage.getItem(`submitiv:${slug}`);
      if (!raw) return;
      const saved = JSON.parse(raw) as { values?: typeof values; session?: SubmissionSession; step?: Step };
      if (saved.values) setValues(saved.values);
      if (saved.session) setSession(saved.session);
      if (saved.step) setStep(saved.step);
    } catch {
      // corrupt/old session data — just start fresh
    }
  }, [slug]);

  useEffect(() => {
    if (!slug) return;
    sessionStorage.setItem(`submitiv:${slug}`, JSON.stringify({ values, session, step }));
  }, [slug, values, session, step]);

  const countdown = useCountdown(data?.form.closes_at ?? null);
  const isOpen = data ? data.deadline.isOpen && (data.form.allow_late && data.form.category !== "assignment" ? true : !countdown.expired) : false;

  const identityFields = data ? data.form.form_fields.filter((f) => IDENTITY_FIELD_TYPES.has(f.field_type)) : [];
  const identityMode = data?.form.identity_mode ?? "email_or_registration";
  const hasEmailField = identityFields.some((f) => f.field_type === "email");
  const hasRegField = identityFields.some((f) => f.field_type === "matric_number");
  const needsExtraEmail = identityMode === "email" && !hasEmailField;
  const needsExtraReg = identityMode === "registration" && !hasRegField;
  const needsExtraEither = identityMode === "email_or_registration" && !hasEmailField && !hasRegField;
  const contentFields = data ? data.form.form_fields.filter((f) => !IDENTITY_FIELD_TYPES.has(f.field_type)) : [];

  const setValue = (fieldId: string, value: string | string[]) => {
    setValues((prev) => ({ ...prev, [fieldId]: value }));
    setErrors((prev) => ({ ...prev, [fieldId]: "" }));
  };

  const validateIdentity = (): boolean => {
    const nextErrors: Record<string, string> = {};
    for (const field of identityFields) {
      const v = values[field.id];
      if (field.is_required && !v) {
        nextErrors[field.id] = "This field is required.";
        continue;
      }
      if (field.field_type === "email" && typeof v === "string" && v && !EMAIL_RE.test(v)) {
        nextErrors[field.id] = "Enter a valid email address.";
      }
    }
    if (needsExtraEmail && !EMAIL_RE.test(extraIdentity.email.trim())) {
      nextErrors.extraEmail = "Enter your email — you will use it with your reference to track this submission.";
    }
    if (needsExtraReg && !extraIdentity.registrationNumber.trim()) {
      nextErrors.extraReg = "Enter your registration number — you will use it with your reference to track this submission.";
    }
    if (needsExtraEither && !extraIdentity.email.trim() && !extraIdentity.registrationNumber.trim()) {
      nextErrors.extraEither = "Enter your email or registration number — you will use it with your reference to track this submission.";
    }
    if (needsExtraEither && extraIdentity.email.trim() && !EMAIL_RE.test(extraIdentity.email.trim())) {
      nextErrors.extraEmail = "Enter a valid email address.";
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const validateWorkspace = (): boolean => {
    if (!data) return false;
    const nextErrors: Record<string, string> = {};
    for (const field of contentFields) {
      if (field.field_type === "file_upload") {
        const file = files[field.id];
        if (field.is_required && !file) {
          nextErrors[field.id] = "This file is required.";
          continue;
        }
        if (file) {
          const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
          if (!data.form.allowed_file_types.includes(ext)) {
            nextErrors[field.id] = `This file is a .${ext} file, which is not accepted here. Please choose one of: ${data.form.allowed_file_types.map((t) => `.${t}`).join(", ")}.`;
          } else if (file.size > data.form.max_upload_size_mb * 1024 * 1024) {
            nextErrors[field.id] = `This file is ${(file.size / 1024 / 1024).toFixed(1)}MB, over the ${data.form.max_upload_size_mb}MB limit. Please choose a smaller file.`;
          }
        }
      } else if (field.is_required) {
        const v = values[field.id];
        if (!v || (Array.isArray(v) && v.length === 0)) nextErrors[field.id] = "This field is required.";
      }
    }
    const chosenFiles = contentFields.filter((f) => f.field_type === "file_upload" && files[f.id]).length;
    if (chosenFiles > data.form.max_files) {
      nextErrors.tooManyFiles = `You chose ${chosenFiles} files, but this submission accepts at most ${data.form.max_files}. Remove ${chosenFiles - data.form.max_files} file${chosenFiles - data.form.max_files === 1 ? "" : "s"} and try again.`;
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  // Step 2 -> Step 3: creates the submission from identity fields only.
  const handleContinue = async () => {
    if (!data || !slug) return;
    if (!validateIdentity()) return;

    // Already created (submitter went Back then forward again) — identity
    // is already saved server-side, don't create a second submission.
    if (session) {
      setStep("workspace");
      return;
    }

    setSubmitting(true);
    setServerError(null);
    try {
      const emailField = identityFields.find((f) => f.field_type === "email");
      const submitterEmail = emailField ? (values[emailField.id] as string | undefined) : undefined;

      const regField = identityFields.find((f) => f.field_type === "matric_number");
      const submitterReg = regField ? (values[regField.id] as string | undefined) : undefined;
      const res = await api.post<{ submission_id: string; reference_number: string; submitter_token?: string | null }>("/submissions", {
        form_slug: slug,
        values,
        submitter_email: submitterEmail ?? (extraIdentity.email.trim() || undefined),
        submitter_registration_number: submitterReg ?? (extraIdentity.registrationNumber.trim() || undefined),
      });
      setSession({ submissionId: res.submission_id, referenceNumber: res.reference_number, submitterToken: res.submitter_token ?? null });
      setStep("workspace");
    } catch (err) {
      if (err instanceof ApiError && err.kind === "conflict") {
        setDuplicate(true);
      } else {
        setServerError({ message: friendlyError(err), retry: isRetryable(err) });
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Step 4: uploads any files, then finalizes the submission.
  const handleSubmitAssignment = async () => {
    if (!data || !slug || !session) return;
    if (!validateWorkspace()) return;

    setSubmitting(true);
    setServerError(null);
    const tokenHeaders = session.submitterToken ? { "x-submitter-token": session.submitterToken } : undefined;
    try {
      const fileFields = contentFields.filter((f) => f.field_type === "file_upload");
      for (const field of fileFields) {
        const file = files[field.id];
        if (!file) continue;
        setUploadStage(`Uploading ${file.name}…`);
        uploadStageRef.current = `Uploading ${file.name}…`;
        const signed = await api.post<{ signed_url: string; token: string; path: string }>(
          `/submissions/${session.submissionId}/files/sign`,
          { field_id: field.id, filename: file.name, mime_type: file.type || "application/octet-stream", size_bytes: file.size },
          tokenHeaders
        );
        await uploadFileToSignedUrl(signed.path, signed.token, file);
        await api.post(`/submissions/${session.submissionId}/files`, {
          field_id: field.id,
          path: signed.path,
          original_name: file.name,
          mime_type: file.type || "application/octet-stream",
          size_bytes: file.size,
        }, tokenHeaders);
      }

      setUploadStage("Finishing your submission…");
      uploadStageRef.current = "Finishing your submission…";
      const contentValues = Object.fromEntries(
        contentFields.filter((f) => f.field_type !== "file_upload").map((f) => [f.id, values[f.id]]).filter(([, v]) => v !== undefined)
      );
      await api.patch<{ submission_id: string; reference_number: string }>(`/submissions/${session.submissionId}/finalize`, {
        values: contentValues,
      }, tokenHeaders);

      sessionStorage.removeItem(`submitiv:${slug}`);
      navigate(`/s/${slug}/receipt/${session.submissionId}?ref=${session.referenceNumber}`);
    } catch (err) {
      // Entered answers and chosen files stay exactly as they are — the
      // student only taps Try again, never re-types anything.
      const stage = uploadStageRef.current;
      const prefix = stage?.startsWith("Uploading")
        ? `${stage.replace("Uploading ", "").replace("…", "")} did not finish uploading. `
        : "";
      setServerError({
        message: `${prefix}${friendlyError(err)} Your answers and files are still here.`,
        retry: true,
      });
    } finally {
      setSubmitting(false);
      setUploadStage(null);
      uploadStageRef.current = null;
    }
  };

  if (notFound) {
    return (
      <StatePage
        pose="lost"
        title="This submission link does not exist"
        description="The link may be old, or one letter may be wrong. Ask your lecturer for the correct link, or check the message where you received it."
        action={
          <Link to="/track">
            <Button size="lg">
              <Search size={16} /> Track a submission
            </Button>
          </Link>
        }
        secondaryAction={
          <Link to="/" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-700 hover:underline underline-offset-2">
            Go to Submitiv home
          </Link>
        }
      />
    );
  }

  if (loadError) {
    return (
      <StatePage
        pose="offline"
        title="We could not load this submission"
        description={friendlyError(loadError)}
        action={
          <Button size="lg" onClick={loadForm}>
            Try again
          </Button>
        }
      />
    );
  }

  if (duplicate) {
    return (
      <StatePage
        pose="duplicate"
        title="You have already submitted"
        description="A submission with your email or registration number is already recorded for this assignment, so a second one cannot be sent. If you kept your reference ID, you can follow its decision and mark."
        action={
          <Link to="/track">
            <Button size="lg">
              <Search size={16} /> Track your submission
            </Button>
          </Link>
        }
        secondaryAction={
          <button
            type="button"
            onClick={() => setDuplicate(false)}
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-700 hover:underline underline-offset-2"
          >
            This is not me — go back
          </button>
        }
      />
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-paper py-12 px-4">
        <div className="max-w-2xl mx-auto">
          <Skeleton className="h-4 w-32 mx-auto mb-6" />
          <div className="bg-white rounded-card shadow-md border border-stone-100 p-8">
            <Skeleton className="h-7 w-2/3 mb-3" />
            <Skeleton className="h-4 w-1/2 mb-7" />
            <div className="flex flex-col gap-5">
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { form } = data;

  return (
    <div className="min-h-screen bg-paper py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-2 mb-6 justify-center text-ink-600 text-sm font-medium">
          <span className="h-1.5 w-1.5 rounded-full bg-primary-500" />
          {form.workspace.name}
        </div>

        <motion.div
          initial={{ opacity: 1, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="bg-white rounded-card shadow-md border border-stone-100 p-8"
        >
          {!isOpen ? (
            <ClosedNotice reason={data.deadline.reason} closesAt={form.closes_at} opensAt={form.opens_at} />
          ) : (
            <AnimatePresence mode="wait">
              {step === "identity" ? (
                <motion.div
                  key="identity"
                  initial={{ opacity: 1, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                >
                  <h1 className="text-2xl font-display text-ink-900">{form.title}</h1>
                  <p className="text-ink-600 text-sm mt-2">Enter your details to begin your submission.</p>

                  <div className="flex flex-col gap-5 mt-7">
                    {identityFields.map((field) => (
                      <FieldRenderer
                        key={field.id}
                        field={field}
                        value={values[field.id]}
                        file={null}
                        error={errors[field.id]}
                        onChange={(v) => setValue(field.id, v)}
                        onFileChange={() => {}}
                        allowedFileTypes={form.allowed_file_types}
                        maxUploadSizeMb={form.max_upload_size_mb}
                      />
                    ))}
                  </div>

                  {(needsExtraEmail || needsExtraEither) && (
                    <div className="mt-5">
                      <TextField
                        label={needsExtraEither ? "Email (for tracking)" : "Email Address *"}
                        type="email"
                        value={extraIdentity.email}
                        error={errors.extraEmail}
                        onChange={(e) => setExtraIdentity((prev) => ({ ...prev, email: e.target.value }))}
                      />
                    </div>
                  )}
                  {(needsExtraReg || needsExtraEither) && (
                    <div className="mt-5">
                      <TextField
                        label={needsExtraEither ? "Registration number (for tracking)" : "Registration Number *"}
                        value={extraIdentity.registrationNumber}
                        error={errors.extraReg}
                        onChange={(e) => setExtraIdentity((prev) => ({ ...prev, registrationNumber: e.target.value }))}
                      />
                    </div>
                  )}
                  {errors.extraEither && <p className="text-xs font-medium text-ink-900 mt-3">Error: {errors.extraEither}</p>}
                  <p className="text-xs text-ink-400 mt-4">
                    After submitting you get a reference ID. Keep it with your{" "}
                    {identityMode === "registration" ? "registration number" : identityMode === "email" ? "email" : "email or registration number"}{" "}
                    to track your decision and mark.
                  </p>

                  {serverError && <InlineError message={serverError.message} onRetry={serverError.retry ? handleContinue : undefined} />}

                  <Button size="lg" className="w-full mt-7" onClick={handleContinue} disabled={submitting}>
                    {submitting ? "Checking…" : "Continue"}
                    {!submitting && <ArrowRight size={16} />}
                  </Button>
                </motion.div>
              ) : (
                <motion.div
                  key="workspace"
                  initial={{ opacity: 1, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 8 }}
                  transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                >
                  <div className="flex items-center justify-between">
                    <h1 className="text-2xl font-display text-ink-900">{form.title}</h1>
                    <Badge tone="success">Open</Badge>
                  </div>
                  {form.description && <p className="text-ink-600 text-sm mt-2">{form.description}</p>}

                  <div className="flex gap-2.5 mt-5">
                    {[
                      [countdown.days, "Days"],
                      [countdown.hours, "Hours"],
                      [countdown.minutes, "Minutes"],
                      [countdown.seconds, "Seconds"],
                    ].map(([val, label]) => (
                      <div key={label as string} className="bg-stone-50 rounded-control px-3 py-2.5 text-center flex-1">
                        <p className="text-lg font-medium tabular-nums text-ink-900">{String(val).padStart(2, "0")}</p>
                        <p className="text-2xs text-ink-400 uppercase tracking-wide mt-0.5">{label}</p>
                      </div>
                    ))}
                  </div>

                  {form.instructions && (
                    <div className="text-sm text-ink-600 mt-5 bg-stone-50 rounded-control px-4 py-3">{form.instructions}</div>
                  )}

                  <div className="flex flex-col gap-5 mt-7">
                    {contentFields.map((field, i) => (
                      <motion.div
                        key={field.id}
                        initial={{ opacity: 1, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3, delay: Math.min(i * 0.04, 0.3), ease: [0.16, 1, 0.3, 1] }}
                      >
                        <FieldRenderer
                          field={field}
                          value={values[field.id]}
                          file={files[field.id] ?? null}
                          error={errors[field.id]}
                          onChange={(v) => setValue(field.id, v)}
                          onFileChange={(f) => setFiles((prev) => ({ ...prev, [field.id]: f }))}
                          allowedFileTypes={form.allowed_file_types}
                          maxUploadSizeMb={form.max_upload_size_mb}
                        />
                      </motion.div>
                    ))}
                  </div>

                  {errors.tooManyFiles && <InlineError message={errors.tooManyFiles} />}
                  {serverError && <InlineError message={serverError.message} onRetry={serverError.retry ? handleSubmitAssignment : undefined} />}

                  <div className="flex gap-3 mt-7">
                    <Button variant="outline" onClick={() => setStep("identity")} disabled={submitting}>
                      <ArrowLeft size={16} /> Back
                    </Button>
                    <Button size="lg" className="flex-1" onClick={handleSubmitAssignment} disabled={submitting}>
                      <UploadCloud size={16} />
                      {uploadStage ?? (submitting ? "Submitting…" : "Submit Assignment")}
                    </Button>
                  </div>
                  <p className="text-xs text-ink-400 text-center mt-3">You will receive a confirmation after submission.</p>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </motion.div>

        <p className="text-center text-xs text-ink-400 mt-6">Powered by Submitiv</p>
      </div>
    </div>
  );
}

function ClosedNotice({
  reason,
  closesAt,
  opensAt,
}: {
  reason?: string;
  closesAt: string | null;
  opensAt: string | null;
}) {
  const copy =
    reason === "not_yet_open"
      ? {
          title: "This submission has not opened yet",
          body: opensAt
            ? `It opens on ${new Date(opensAt).toLocaleString()}. Come back then with this same link.`
            : "Come back later with this same link.",
        }
      : reason === "draft"
        ? {
            title: "This submission is not published yet",
            body: "Your lecturer has not opened it for submissions. Ask them for the live link when it is ready.",
          }
        : reason === "archived"
          ? {
              title: "This submission is archived",
              body: "It is no longer accepting submissions. If you submitted before, your record and mark are still safe to track.",
            }
          : reason === "closed"
            ? {
                title: "This submission is closed",
                body: "Your lecturer closed it, so nothing more can be sent. If you submitted before, you can still follow your decision and mark.",
              }
            : {
                title: "Timeout — link not available",
                body: closesAt ? `Submissions closed on ${new Date(closesAt).toLocaleString()}. This link is no longer available.` : "This link is no longer available.",
              };

  return (
    <div className="text-center py-10" role="status">
      <div className="flex justify-center mb-1">
        <ClockCharacter pose="closed" size={132} />
      </div>
      <h2 className="font-semibold text-lg text-ink-900">{copy.title}</h2>
      <p className="text-sm text-ink-600 mt-2 max-w-sm mx-auto leading-relaxed">{copy.body}</p>
      <Link to="/track" className="inline-block mt-6">
        <Button size="lg">
          <Search size={16} /> Track your submission
        </Button>
      </Link>
      <p className="text-xs text-ink-400 mt-3">Use the reference ID from your receipt, with your email or registration number.</p>
    </div>
  );
}

function FieldRenderer({
  field,
  value,
  file,
  error,
  onChange,
  onFileChange,
  allowedFileTypes,
  maxUploadSizeMb,
}: {
  field: FormDetail["form_fields"][number];
  value: string | string[] | undefined;
  file: File | null;
  error?: string;
  onChange: (v: string | string[]) => void;
  onFileChange: (f: File | null) => void;
  allowedFileTypes: string[];
  maxUploadSizeMb: number;
}) {
  const label = `${field.label}${field.is_required ? " *" : ""}`;

  switch (field.field_type) {
    case "rich_text":
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <RichTextEditor value={(value as string) ?? ""} onChange={onChange} placeholder={field.placeholder ?? undefined} />
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );

    case "long_text":
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <textarea
            rows={4}
            placeholder={field.placeholder ?? undefined}
            value={(value as string) ?? ""}
            onChange={(e) => onChange(e.target.value)}
            className="rounded-control border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
          />
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );

    case "dropdown":
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <select
            value={(value as string) ?? ""}
            onChange={(e) => onChange(e.target.value)}
            className="rounded-control border border-stone-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
          >
            <option value="">Select…</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );

    case "radio":
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <div className="flex flex-col gap-2">
            {(field.options ?? []).map((opt) => (
              <label key={opt} className="flex items-center gap-2 text-sm text-ink-900">
                <input type="radio" name={field.id} checked={value === opt} onChange={() => onChange(opt)} className="text-primary-500" />
                {opt}
              </label>
            ))}
          </div>
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );

    case "checkbox": {
      const arr = Array.isArray(value) ? value : [];
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <div className="flex flex-col gap-2">
            {(field.options ?? []).map((opt) => (
              <label key={opt} className="flex items-center gap-2 text-sm text-ink-900">
                <input
                  type="checkbox"
                  checked={arr.includes(opt)}
                  onChange={(e) => onChange(e.target.checked ? [...arr, opt] : arr.filter((o) => o !== opt))}
                  className="rounded text-primary-500"
                />
                {opt}
              </label>
            ))}
          </div>
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );
    }

    case "file_upload":
      return (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-ink-900">{label}</label>
          <FileDropzone file={file} onChange={onFileChange} accept={allowedFileTypes} maxSizeMb={maxUploadSizeMb} />
          {error && <p className="text-xs text-danger-500">{error}</p>}
        </div>
      );

    case "date":
      return (
        <TextField label={label} type="date" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} error={error} />
      );

    case "number":
      return (
        <TextField label={label} type="number" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} error={error} />
      );

    case "email":
      return (
        <TextField label={label} type="email" placeholder={field.placeholder ?? undefined} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} error={error} />
      );

    case "url":
      return (
        <TextField label={label} type="url" placeholder={field.placeholder ?? undefined} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} error={error} />
      );

    default:
      return (
        <TextField label={label} placeholder={field.placeholder ?? undefined} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} error={error} />
      );
  }
}
