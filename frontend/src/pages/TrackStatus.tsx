import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  MessageSquareText,
  RotateCcw,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import {
  clearTrackingSession,
  loadTrackingSession,
  trackingTimeline,
  type Tracking,
  type TrackingSession,
} from "../lib/tracking.js";

const STATUS_COPY: Record<string, { title: string; line: string }> = {
  pending: { title: "Received — waiting for review", line: "Your lecturer has your submission. Check back here for the decision and your mark." },
  reviewed: { title: "Reviewed", line: "Your lecturer has reviewed this submission." },
  needs_correction: { title: "Correction needed", line: "Your lecturer asked you to fix something. Read the comment below and follow their instruction." },
  rejected: { title: "Not accepted", line: "Your lecturer did not accept this submission. The reason is below." },
  legacy: { title: "Received", line: "Your submission is on record. Check back here for updates." },
};

/**
 * Dedicated status page. Data arrives via router state, backed by
 * sessionStorage so a refresh keeps it — reference and identity are never
 * in the URL. A direct visit with no session goes back to /track.
 */
export default function TrackStatus() {
  const location = useLocation();
  const navigate = useNavigate();
  const session: TrackingSession | null =
    (location.state as TrackingSession | null)?.tracking
      ? (location.state as TrackingSession)
      : loadTrackingSession();

  useEffect(() => {
    if (!session) navigate("/track", { replace: true });
  }, [session, navigate]);

  if (!session) return null;
  const { tracking, identity } = session;
  const status = STATUS_COPY[tracking.review_status ?? "legacy"];
  const steps = trackingTimeline(tracking);
  const courseLine = [tracking.course_code, tracking.course_title].filter(Boolean).join(" — ");

  const checkAnother = () => {
    clearTrackingSession();
    navigate("/track");
  };

  return (
    <div className="min-h-screen bg-paper py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-center mb-6">
          <Link to="/" aria-label="Submitiv home">
            <Wordmark className="text-2xl" />
          </Link>
        </div>

        <motion.div
          initial={{ opacity: 1, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="bg-white rounded-card shadow-md border border-stone-100 p-8"
        >
          <p className="text-xs font-medium text-primary-700 uppercase tracking-wide">
            {courseLine || tracking.workspace_name || "Submission status"}
          </p>
          <h1 className="text-2xl font-display text-ink-900 mt-1.5">{tracking.form_title}</h1>

          <div className="flex items-start gap-3 mt-6">
            <StatusIcon reviewStatus={tracking.review_status} />
            <div>
              <h2 className="font-semibold text-lg text-ink-900">{status.title}</h2>
              <p className="text-sm text-ink-600 mt-1">{status.line}</p>
            </div>
          </div>

          {tracking.review_status === "reviewed" && tracking.score !== null && tracking.max_score !== null && (
            <div className="bg-primary-50 border border-primary-100 rounded-control px-5 py-4 mt-6 text-center">
              <p className="text-xs font-medium text-primary-700 uppercase tracking-wide">Your mark</p>
              <p className="text-4xl font-display font-medium text-ink-900 mt-1 tabular-nums">
                {tracking.score} <span className="text-ink-400 text-2xl font-medium">/ {tracking.max_score}</span>
              </p>
            </div>
          )}

          {tracking.feedback && (
            <div className="bg-stone-50 border border-stone-100 rounded-control px-4 py-3.5 mt-6">
              <p className="flex items-center gap-1.5 text-xs font-medium text-ink-400 uppercase tracking-wide">
                <MessageSquareText size={14} /> Lecturer's comment
              </p>
              <p className="text-sm text-ink-900 mt-1.5 whitespace-pre-wrap">{tracking.feedback}</p>
            </div>
          )}

          {tracking.review_status === "needs_correction" && (
            <p className="text-sm text-ink-600 mt-4">
              Fix what your lecturer pointed out, then follow their instruction for resubmitting.
              Keep this reference ID — it is your proof for this submission.
            </p>
          )}

          <ol className="mt-8 space-y-0" aria-label="Submission timeline">
            {steps.map((step, i) => (
              <li key={step.label} className="flex gap-3.5">
                <div className="flex flex-col items-center">
                  <span
                    className={`h-3 w-3 rounded-full mt-1 shrink-0 ${
                      step.state === "done"
                        ? "bg-primary-500"
                        : step.state === "alert"
                          ? "bg-ink-900"
                          : step.state === "current"
                            ? "bg-white border-2 border-primary-500"
                            : "bg-stone-200"
                    }`}
                  />
                  {i < steps.length - 1 && <span className="w-px flex-1 bg-stone-200 my-1" />}
                </div>
                <div className="pb-5">
                  <p className="text-sm font-semibold text-ink-900">{step.label}</p>
                  <p className="text-sm text-ink-600 mt-0.5">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>

          <dl className="pt-5 border-t border-stone-100 space-y-2.5 text-sm">
            {courseLine && <Row label="Course" value={courseLine} />}
            <Row label="Submission" value={tracking.form_title} />
            {tracking.workspace_name && <Row label="Organization" value={tracking.workspace_name} />}
            <Row label="Reference ID" value={tracking.reference_number} mono />
            <Row label="Identity used" value={identity} />
            <Row label="Submitted" value={new Date(tracking.submitted_at).toLocaleString()} />
            <Row label="Deadline" value={new Date(tracking.deadline).toLocaleString()} />
            {tracking.reviewed_at && <Row label="Decided" value={new Date(tracking.reviewed_at).toLocaleString()} />}
          </dl>

          <div className="flex flex-col sm:flex-row gap-2.5 mt-8">
            <Button variant="outline" className="min-h-[44px] flex-1" onClick={checkAnother}>
              <RotateCcw size={16} /> Check another submission
            </Button>
            <Button variant="outline" className="min-h-[44px] flex-1" onClick={() => navigate("/")}>
              <ArrowLeft size={16} /> Back to Submitiv
            </Button>
          </div>
        </motion.div>

        <p className="text-center text-xs text-ink-400 mt-6">Powered by Submitiv</p>
      </div>
    </div>
  );
}

function StatusIcon({ reviewStatus }: { reviewStatus: Tracking["review_status"] }) {
  const base = "mx-0 h-11 w-11 shrink-0 rounded-full flex items-center justify-center";
  if (reviewStatus === "reviewed") {
    return (
      <div className={`${base} bg-success-50`}>
        <CheckCircle2 className="text-success-500" size={22} />
      </div>
    );
  }
  if (reviewStatus === "needs_correction") {
    return (
      <div className={`${base} bg-primary-50`}>
        <TriangleAlert className="text-primary-600" size={22} />
      </div>
    );
  }
  if (reviewStatus === "rejected") {
    return (
      <div className={`${base} bg-stone-100`}>
        <XCircle className="text-ink-900" size={22} />
      </div>
    );
  }
  return (
    <div className={`${base} bg-stone-100`}>
      <Clock className="text-ink-600" size={22} />
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-ink-400 shrink-0">{label}</dt>
      <dd className={mono ? "font-mono text-ink-900 tabular-nums text-right break-all" : "text-ink-900 text-right break-all"}>
        {value}
      </dd>
    </div>
  );
}
