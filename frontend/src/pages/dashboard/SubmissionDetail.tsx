import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Download, Eye, FileText } from "lucide-react";
import { FileViewer } from "../../components/FileViewer.js";
import { fileKind, previewLabel } from "../../lib/fileViewer.js";
import { DashboardLayout } from "../../components/DashboardLayout.js";
import { Card } from "../../components/ui/Card.js";
import { Skeleton } from "../../components/ui/Skeleton.js";
import { ReviewStatusBadge, SubmissionStatusBadge } from "../../components/ui/Badge.js";
import { useToast } from "../../contexts/ToastContext.js";
import { feedbackRequired, reviewStatusLabel, validateGrade, validateReview, type ReviewOutcome } from "../../lib/review.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { Button } from "../../components/ui/Button.js";
import { api } from "../../lib/api.js";
import { sanitizeRichText } from "../../lib/sanitize.js";
import type { SubmissionDetail as SubmissionDetailType } from "../../types/domain.js";

const OUTCOME_BUTTONS: Array<{ value: ReviewOutcome; label: string }> = [
  { value: "reviewed", label: "Mark as reviewed" },
  { value: "needs_correction", label: "Needs correction" },
  { value: "rejected", label: "Reject" },
];

export default function SubmissionDetail() {
  const { id: formId, submissionId } = useParams<{ id: string; submissionId: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const [detail, setDetail] = useState<SubmissionDetailType | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [outcome, setOutcome] = useState<ReviewOutcome | null>(null);
  const [feedback, setFeedback] = useState("");
  const [score, setScore] = useState("");
  const [maxScore, setMaxScore] = useState("");
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  // One idempotency key per review intent (outcome + feedback). A retry of
  // the same intent reuses the key, so the server returns the original
  // result instead of reviewing or emailing twice.
  const reviewKey = useRef<{ signature: string; key: string } | null>(null);

  const load = useCallback(() => {
    if (!submissionId) return Promise.resolve();
    setLoadError(false);
    return api
      .get<SubmissionDetailType>(`/submissions/manage/${submissionId}`)
      .then(setDetail)
      .catch(() => setLoadError(true));
  }, [submissionId]);

  useEffect(() => {
    load();
  }, [load]);

  const submitReview = async () => {
    if (!submissionId || !outcome || submittingReview) return;
    const validationError = validateReview(outcome, feedback) ?? validateGrade(outcome, score, maxScore);
    if (validationError) {
      setReviewError(validationError);
      return;
    }
    if (outcome === "rejected" && !window.confirm("Reject this submission? The submitter will get your feedback by email if they left one.")) {
      return;
    }
    const signature = `${outcome}\n${feedback.trim()}\n${score.trim()}\n${maxScore.trim()}`;
    if (reviewKey.current?.signature !== signature) {
      reviewKey.current = { signature, key: crypto.randomUUID() };
    }
    setSubmittingReview(true);
    setReviewError(null);
    try {
      await api.patch(
        `/submissions/manage/${submissionId}/review`,
        {
          outcome,
          feedback: feedback.trim() || undefined,
          score: score.trim() ? Number(score) : undefined,
          max_score: maxScore.trim() ? Number(maxScore) : undefined,
        },
        { "Idempotency-Key": reviewKey.current.key }
      );
      toast.show(`Submission marked as ${reviewStatusLabel(outcome).toLowerCase()}`);
      setOutcome(null);
      setFeedback("");
      setScore("");
      setMaxScore("");
      reviewKey.current = null;
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save this review. Please try again.";
      setReviewError(message);
      // Someone else may have reviewed it first — show the true state.
      if (message.includes("already been reviewed")) await load();
    } finally {
      setSubmittingReview(false);
    }
  };

  if (loadError) {
    return (
      <DashboardLayout title="Submission" action={<span />}>
        <ErrorState
          title="This submission could not load"
          description="It may have been removed, you may not have access to it, or your connection dropped. Try again first."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button onClick={load}>Try again</Button>
              <Button variant="outline" onClick={() => navigate(`/dashboard/forms/${formId}`)}>
                Back to submissions
              </Button>
            </div>
          }
        />
      </DashboardLayout>
    );
  }

  if (!detail) {
    return (
      <DashboardLayout title="Submission" action={<span />}>
        <div className="max-w-2xl mx-auto">
          <Skeleton className="h-64" />
        </div>
      </DashboardLayout>
    );
  }

  const { submission, values, files, review_history } = detail;
  const canReview =
    submission.status === "completed" &&
    (submission.review_status === null || submission.review_status === "pending");
  const valueByField = new Map(values.map((v) => [v.field_id, v.value_text ?? v.value_json]));
  const fieldsSorted = [...submission.form.form_fields].sort((a, b) => a.position - b.position);
  const selectedFile = files.find((f) => f.id === selectedFileId) ?? files[0] ?? null;

  return (
    <DashboardLayout title={submission.reference_number} action={<span />}>
      <div className="max-w-6xl mx-auto flex flex-col gap-5">
        <Link to={`/dashboard/forms/${formId}`} className="flex items-center gap-1.5 text-sm text-ink-600 hover:text-ink-900 w-fit">
          <ArrowLeft size={14} /> Back to submissions
        </Link>

        {/* Desktop: file viewer left, grading/comments/correction sticky
            right, so reviewing never means download-and-come-back.
            Mobile: single column, viewer opens as a bottom sheet. */}
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <Card className="order-1 lg:col-start-1">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-sm text-primary-700">{submission.reference_number}</p>
              <p className="text-xs text-ink-400 mt-1">{new Date(submission.submitted_at).toLocaleString()}</p>
              {(submission.submitter_email || submission.submitter_registration_number) && (
                <p className="text-xs text-ink-600 mt-1">
                  {[submission.submitter_registration_number, submission.submitter_email].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
            <SubmissionStatusBadge status={submission.status} />
          </div>
        </Card>

        <Card className="order-3 lg:col-start-2 lg:row-start-1 lg:row-span-3 lg:sticky lg:top-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="font-semibold text-ink-900">Review</h2>
            <ReviewStatusBadge status={submission.review_status} showLegacyLabel />
          </div>

          {submission.review_status && submission.review_status !== "pending" ? (
            <div className="mt-3">
              {submission.reviewed_at && (
                <p className="text-xs text-ink-400">
                  Decided {new Date(submission.reviewed_at).toLocaleString()}
                </p>
              )}
              {submission.review_status === "reviewed" && submission.score != null && submission.max_score != null && (
                <p className="text-sm text-ink-900 mt-2">
                  Mark: <span className="font-medium tabular-nums">{submission.score} / {submission.max_score}</span>
                </p>
              )}
              {submission.review_feedback && (
                <p className="text-sm text-ink-900 mt-2 whitespace-pre-wrap">{submission.review_feedback}</p>
              )}
            </div>
          ) : submission.status !== "completed" ? (
            <p className="text-sm text-ink-600 mt-3">
              This submission is not finished yet. Review opens once the submitter completes it.
            </p>
          ) : (
            canReview && (
              <div className="mt-4">
                <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Review outcome">
                  {OUTCOME_BUTTONS.map((button) => (
                    <Button
                      key={button.value}
                      variant={outcome === button.value ? (button.value === "rejected" ? "danger" : "primary") : "outline"}
                      size="sm"
                      aria-pressed={outcome === button.value}
                      disabled={submittingReview}
                      onClick={() => {
                        setOutcome(button.value);
                        setReviewError(null);
                      }}
                    >
                      {button.label}
                    </Button>
                  ))}
                </div>

                {outcome && (
                  <div className="mt-4">
                    <label htmlFor="review-feedback" className="text-sm font-medium text-ink-900">
                      {feedbackRequired(outcome)
                        ? outcome === "rejected"
                          ? "Reason for rejecting (required)"
                          : "What needs to be corrected? (required)"
                        : "Feedback (optional)"}
                    </label>
                    <textarea
                      id="review-feedback"
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      maxLength={2000}
                      rows={4}
                      disabled={submittingReview}
                      placeholder={
                        outcome === "rejected"
                          ? "Tell the submitter plainly why this was not accepted."
                          : outcome === "needs_correction"
                            ? "Tell the submitter exactly what to fix."
                            : "A short note for the submitter, if you want."
                      }
                      className="w-full mt-2 px-3 py-2 rounded-control border border-stone-200 text-sm transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 disabled:opacity-50"
                    />
                    {outcome === "reviewed" && (
                      <div className="grid grid-cols-2 gap-3 mt-4">
                        <div>
                          <label htmlFor="review-score" className="text-sm font-medium text-ink-900">Score (optional)</label>
                          <input
                            id="review-score"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            value={score}
                            disabled={submittingReview}
                            onChange={(e) => setScore(e.target.value)}
                            placeholder="18"
                            className="w-full mt-2 px-3 min-h-[48px] rounded-control border border-stone-200 text-base transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label htmlFor="review-max-score" className="text-sm font-medium text-ink-900">Out of</label>
                          <input
                            id="review-max-score"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            value={maxScore}
                            disabled={submittingReview}
                            onChange={(e) => setMaxScore(e.target.value)}
                            placeholder="20"
                            className="w-full mt-2 px-3 min-h-[48px] rounded-control border border-stone-200 text-base transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 disabled:opacity-50"
                          />
                        </div>
                        <p className="col-span-2 text-xs text-ink-400">The student sees this mark on the tracking page once you save.</p>
                      </div>
                    )}
                    {reviewError && (
                      <p role="alert" className="text-sm text-danger-600 mt-2">{reviewError}</p>
                    )}
                    <div className="flex items-center gap-2 mt-3">
                      <Button
                        variant={outcome === "rejected" ? "danger" : "primary"}
                        size="md"
                        disabled={submittingReview}
                        onClick={submitReview}
                      >
                        {submittingReview ? "Saving…" : "Save review"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="md"
                        disabled={submittingReview}
                        onClick={() => {
                          setOutcome(null);
                          setFeedback("");
                          setReviewError(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                    <p className="text-xs text-ink-400 mt-3">
                      The submitter can follow up on the tracking page with their reference ID. They also get this decision
                      {feedbackRequired(outcome) ? " and your feedback" : ""} by email if they left one.
                    </p>
                  </div>
                )}
              </div>
            )
          )}

          {review_history.length > 0 && (
            <div className="mt-5 pt-4 border-t border-stone-100">
              <h3 className="text-sm font-semibold text-ink-900 mb-2">History</h3>
              <ul className="flex flex-col gap-2">
                {review_history.map((entry) => (
                  <li key={entry.id} className="text-sm text-ink-600">
                    <span className="font-medium text-ink-900">
                      {reviewStatusLabel(entry.metadata?.new_review_status ?? null)}
                    </span>{" "}
                    · {new Date(entry.created_at).toLocaleString()}
                    {entry.metadata?.feedback && (
                      <span className="block text-ink-600 mt-0.5 whitespace-pre-wrap">{entry.metadata.feedback}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card className="order-4 lg:col-start-1">
          <h2 className="font-semibold text-ink-900 mb-4">Responses</h2>
          <div className="flex flex-col divide-y divide-stone-100">
            {fieldsSorted.map((field) => {
              const raw = valueByField.get(field.id);
              const value = Array.isArray(raw) ? raw.join(", ") : (raw as string) ?? "—";
              return (
                <div key={field.id} className="py-3">
                  <p className="text-xs text-ink-400">{field.label}</p>
                  {field.field_type === "rich_text" ? (
                    // Submitter-authored HTML is untrusted — always sanitize
                    // before rendering (Phase 3E-0 stored-XSS fix).
                    <div className="text-sm text-ink-900 mt-1 prose-sm" dangerouslySetInnerHTML={{ __html: sanitizeRichText(value) }} />
                  ) : (
                    <p className="text-sm text-ink-900 mt-1">{value}</p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {files.length > 0 && (
          <div className="order-2 lg:col-start-1 flex flex-col gap-5 min-w-0">
            <Card>
              <h2 className="font-semibold text-ink-900 mb-4">Files</h2>
              <div className="flex flex-col gap-2">
                {files.map((file) => {
                  const kind = fileKind(file.mime_type, file.original_name);
                  const selected = selectedFile?.id === file.id;
                  return (
                    <div
                      key={file.id}
                      className={`flex items-center rounded-control border transition-colors ${
                        selected ? "border-primary-600 bg-primary-50/40" : "border-stone-200 hover:border-stone-300"
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedFileId(file.id);
                          setViewerOpen(true);
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 px-3.5 min-h-[48px] text-left"
                      >
                        <FileText size={16} className="text-primary-700 shrink-0" />
                        <span className="text-sm text-ink-900 truncate">{file.original_name}</span>
                        <span className="text-xs text-ink-400 shrink-0">
                          {(file.size_bytes / 1024 / 1024).toFixed(1)}MB
                        </span>
                        <span className="ml-auto flex items-center gap-1 text-xs font-medium text-primary-700 shrink-0">
                          <Eye size={14} /> {previewLabel(kind)}
                        </span>
                      </button>
                      <a
                        href={file.download_url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Download ${file.original_name}`}
                        className="min-w-[44px] min-h-[48px] grid place-items-center text-ink-400 shrink-0"
                      >
                        <Download size={16} />
                      </a>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-ink-400 mt-3">
                Preview opens here. Grade, comment or ask for correction beside it, no download needed.
              </p>
            </Card>

            {selectedFile && (
              <div className={viewerOpen ? "contents" : "hidden lg:contents"}>
                <FileViewer
                  file={selectedFile}
                  submissionId={submission.id}
                  onClose={() => setViewerOpen(false)}
                />
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </DashboardLayout>
  );
}
