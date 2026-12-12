import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { CheckCircle2, Clock, MessageSquareText, Search, TriangleAlert, XCircle } from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/TextField.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import { api } from "../lib/api.js";

interface Tracking {
  reference_number: string;
  form_title: string;
  workspace_name: string | null;
  submitted_at: string;
  deadline: string;
  status: string;
  review_status: "pending" | "reviewed" | "needs_correction" | "rejected" | null;
  feedback: string | null;
  reviewed_at: string | null;
  score: number | null;
  max_score: number | null;
}

const STATUS_COPY: Record<string, { title: string; line: string }> = {
  pending: { title: "Received — waiting for review", line: "Your lecturer has your submission. Check back here for the decision and your mark." },
  reviewed: { title: "Reviewed", line: "Your lecturer has reviewed this submission." },
  needs_correction: { title: "Correction needed", line: "Your lecturer asked you to fix something. Read the comment below and follow their instruction." },
  rejected: { title: "Not accepted", line: "Your lecturer did not accept this submission. The reason is below." },
  legacy: { title: "Received", line: "Your submission is on record. Check back here for updates." },
};

export default function TrackSubmission() {
  const [searchParams] = useSearchParams();
  const [reference, setReference] = useState(searchParams.get("ref") ?? "");
  const [identity, setIdentity] = useState("");
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleTrack = async () => {
    if (!reference.trim() || !identity.trim() || checking) return;
    setChecking(true);
    setError(null);
    try {
      const res = await api.post<{ tracking: Tracking }>("/submissions/track", {
        reference: reference.trim(),
        identity: identity.trim(),
      });
      setTracking(res.tracking);
    } catch (err) {
      setTracking(null);
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setChecking(false);
    }
  };

  const status = tracking ? STATUS_COPY[tracking.review_status ?? "legacy"] : null;

  return (
    <div className="min-h-screen bg-paper py-12 px-4">
      <div className="max-w-xl mx-auto">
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
          <h1 className="text-2xl font-display text-ink-900">Track your submission</h1>
          <p className="text-ink-600 text-sm mt-2">
            Enter the reference ID from your receipt, plus the email or registration number you submitted with.
          </p>

          <div className="flex flex-col gap-5 mt-7">
            <TextField
              label="Reference ID"
              placeholder="SUB-7K4P-9X2M"
              autoCapitalize="characters"
              autoComplete="off"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
            <TextField
              label="Email or registration number"
              placeholder="you@example.com or FUD/IT/22/001"
              autoComplete="off"
              value={identity}
              onChange={(e) => setIdentity(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleTrack()}
            />
          </div>

          {error && (
            <p role="alert" className="text-sm font-medium text-ink-900 mt-4">
              {error}
            </p>
          )}

          <Button size="lg" className="w-full mt-7" onClick={handleTrack} disabled={checking || !reference.trim() || !identity.trim()}>
            <Search size={16} />
            {checking ? "Checking…" : "Check status"}
          </Button>
          <p className="text-xs text-ink-400 text-center mt-3">
            Only you can see your result — both your reference and your identity must match.
          </p>

          {tracking && status && (
            <div className="mt-8 pt-6 border-t border-stone-100" aria-live="polite">
              <div className="flex items-start gap-3">
                <StatusIcon reviewStatus={tracking.review_status} />
                <div>
                  <h2 className="font-semibold text-lg text-ink-900">{status.title}</h2>
                  <p className="text-sm text-ink-600 mt-1">{status.line}</p>
                </div>
              </div>

              {tracking.review_status === "reviewed" && tracking.score !== null && tracking.max_score !== null && (
                <div className="bg-primary-50 border border-primary-100 rounded-control px-5 py-4 mt-5 text-center">
                  <p className="text-xs font-medium text-primary-700 uppercase tracking-wide">Your mark</p>
                  <p className="text-3xl font-extrabold text-ink-900 mt-1 tabular-nums">
                    {tracking.score} <span className="text-ink-400 text-xl font-semibold">/ {tracking.max_score}</span>
                  </p>
                </div>
              )}

              {tracking.feedback && (
                <div className="bg-stone-50 border border-stone-100 rounded-control px-4 py-3.5 mt-5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-ink-400 uppercase tracking-wide">
                    <MessageSquareText size={14} /> Lecturer's comment
                  </p>
                  <p className="text-sm text-ink-900 mt-1.5 whitespace-pre-wrap">{tracking.feedback}</p>
                </div>
              )}

              <dl className="mt-6 space-y-2.5 text-sm">
                <Row label="Submission" value={tracking.form_title} />
                {tracking.workspace_name && <Row label="Organization" value={tracking.workspace_name} />}
                <Row label="Reference ID" value={tracking.reference_number} mono />
                <Row label="Submitted" value={new Date(tracking.submitted_at).toLocaleString()} />
                <Row label="Deadline" value={new Date(tracking.deadline).toLocaleString()} />
                {tracking.reviewed_at && <Row label="Decided" value={new Date(tracking.reviewed_at).toLocaleString()} />}
              </dl>
            </div>
          )}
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
      <dt className="text-ink-400">{label}</dt>
      <dd className={mono ? "font-mono text-ink-900 tabular-nums text-right" : "text-ink-900 text-right"}>{value}</dd>
    </div>
  );
}
