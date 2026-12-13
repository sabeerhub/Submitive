import { useEffect, useState } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Printer, Mail, Download, Search } from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { api } from "../lib/api.js";
import { ApiError, friendlyError } from "../lib/errors.js";
import { StatePage } from "../components/StatePage.js";
import { ClockCharacter } from "../components/ui/ClockCharacter.js";

interface Receipt {
  id: string;
  reference_number: string;
  submitted_at: string;
  completed_at: string | null;
  submitter_email: string | null;
  submitter_registration_number?: string | null;
  submitter_name: string | null;
  forms: { title: string; identity_mode?: string; workspace: { name: string } };
}

export default function SubmissionReceipt() {
  const { submissionId } = useParams<{ slug: string; submissionId: string }>();
  const [searchParams] = useSearchParams();
  const ref = searchParams.get("ref") ?? "";
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [emailSent, setEmailSent] = useState(false);

  const loadReceipt = () => {
    if (!submissionId || !ref) {
      setNotFound(true);
      return;
    }
    setLoadError(null);
    api
      .get<{ receipt: Receipt }>(`/submissions/${submissionId}/receipt?ref=${encodeURIComponent(ref)}`)
      .then((res) => setReceipt(res.receipt))
      .catch((err) => {
        if (err instanceof ApiError && err.kind === "not_found") setNotFound(true);
        else setLoadError(err);
      });
  };

  useEffect(loadReceipt, [submissionId, ref]);

  const handlePrint = () => window.print();
  const handleEmail = () => {
    if (!receipt?.submitter_email) return;
    setEmailSent(true);
  };
  const handleDownload = () => {
    if (!receipt) return;
    const lines = [
      "SUBMITIV — SUBMISSION RECEIPT",
      "",
      `Submission ID: ${receipt.reference_number}`,
      receipt.submitter_name ? `Name: ${receipt.submitter_name}` : null,
      receipt.submitter_email ? `Email: ${receipt.submitter_email}` : null,
      receipt.submitter_registration_number ? `Registration number: ${receipt.submitter_registration_number}` : null,
      "Track your submission: open the Track page and enter this reference ID with the email or registration number you submitted with.",
      `Submitted At: ${new Date(receipt.completed_at ?? receipt.submitted_at).toLocaleString()}`,
      `Form: ${receipt.forms.title}`,
      `Organization: ${receipt.forms.workspace.name}`,
    ].filter(Boolean);
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `receipt-${receipt.reference_number}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (notFound) {
    return (
      <StatePage
        pose="lost"
        title="We could not find this receipt"
        description="The receipt link may be incomplete or old. Your submission itself is not lost — use your reference ID to track it instead."
        action={
          <Link to="/track">
            <Button size="lg">
              <Search size={16} /> Track your submission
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
        title="We could not load your receipt"
        description={`${friendlyError(loadError)} Your submission is safe — this is only the receipt page.`}
        action={
          <Button size="lg" onClick={loadReceipt}>
            Try again
          </Button>
        }
      />
    );
  }

  if (!receipt) {
    return (
      <div className="min-h-screen bg-paper flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full bg-white rounded-card shadow-md border border-stone-100 p-8">
          <Skeleton className="h-12 w-12 rounded-full mx-auto mb-4" />
          <Skeleton className="h-6 w-1/2 mx-auto mb-2" />
          <Skeleton className="h-4 w-3/4 mx-auto mb-6" />
          <Skeleton className="h-32" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-paper flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 1, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="max-w-md w-full bg-white rounded-card shadow-md border border-stone-100 p-8 text-center print:shadow-none print:border-none"
      >
        <motion.div
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="flex justify-center mb-1"
        >
          <ClockCharacter pose="success" size={132} />
        </motion.div>
        <h1 className="font-display text-xl text-ink-900">Submission Successful</h1>
        <p className="text-sm text-ink-600 mt-1.5">
          Thank you! Your submission to <strong className="text-ink-900">{receipt.forms.title}</strong> has been received and timestamped.
        </p>

        <div className="text-left bg-stone-50 rounded-control px-4 py-4 mt-6 space-y-2.5 border border-stone-100">
          <Row label="Reference ID" value={receipt.reference_number} mono />
          {receipt.submitter_name && <Row label="Name" value={receipt.submitter_name} />}
          {receipt.submitter_email && <Row label="Email" value={receipt.submitter_email} />}
          {receipt.submitter_registration_number && <Row label="Registration number" value={receipt.submitter_registration_number} />}
          <Row label="Submitted At" value={new Date(receipt.completed_at ?? receipt.submitted_at).toLocaleString()} />
          <Row label="Organization" value={receipt.forms.workspace.name} />
        </div>

        <p className="text-sm text-ink-600 mt-5">
          Keep this reference ID safe. With it and the{" "}
          {receipt.forms.identity_mode === "registration"
            ? "registration number"
            : receipt.forms.identity_mode === "email"
              ? "email"
              : "email or registration number"}{" "}
          you submitted with, you can follow up anytime — review decision, lecturer comment and your mark.
        </p>
        <Link to={`/track?ref=${encodeURIComponent(receipt.reference_number)}`} className="block mt-4 print:hidden">
          <Button size="lg" className="w-full">
            <Search size={16} /> Track your submission
          </Button>
        </Link>

        <div className="flex gap-3 mt-4 print:hidden flex-wrap">
          <Button variant="outline" className="flex-1" onClick={handleDownload}>
            <Download size={16} /> Download
          </Button>
          <Button variant="outline" className="flex-1" onClick={handlePrint}>
            <Printer size={16} /> Print
          </Button>
          {receipt.submitter_email && (
            <Button variant="outline" className="flex-1" onClick={handleEmail} disabled={emailSent}>
              <Mail size={16} /> {emailSent ? "Sent" : "Email receipt"}
            </Button>
          )}
        </div>

        <Link to="/" className="text-xs text-ink-400 mt-6 inline-block print:hidden hover:text-ink-600 transition-colors">
          Return to Home
        </Link>
      </motion.div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-ink-400">{label}</span>
      <span className={mono ? "font-mono text-ink-900 tabular-nums" : "text-ink-900"}>{value}</span>
    </div>
  );
}
