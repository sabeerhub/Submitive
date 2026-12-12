import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Search } from "lucide-react";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/TextField.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import { api } from "../lib/api.js";
import { ApiError, friendlyError } from "../lib/errors.js";
import { saveTrackingSession, type Tracking } from "../lib/tracking.js";

/**
 * Entry only. On success the student goes to a different page
 * (/track/status) with the full details — the result never renders under
 * this form, and reference + identity never enter the URL.
 */
export default function TrackSubmission() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [reference, setReference] = useState(searchParams.get("ref") ?? "");
  const [identity, setIdentity] = useState("");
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
      const session = { tracking: res.tracking, identity: identity.trim() };
      saveTrackingSession(session);
      navigate("/track/status", { state: session });
    } catch (err) {
      // Wrong reference and wrong identity must read identically, so
      // nobody can probe which part failed. Other failures (offline,
      // rate limit, server) get their own plain next step.
      if (err instanceof ApiError && err.kind === "not_found") {
        setError(
          "We could not find a submission with that reference and identity. Check both exactly as they were on your receipt, then try again."
        );
      } else {
        setError(friendlyError(err));
      }
    } finally {
      setChecking(false);
    }
  };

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
            <p
              role="alert"
              className="mt-4 rounded-control border border-stone-200 border-l-4 border-l-primary-600 px-4 py-3 text-sm text-ink-900"
            >
              {error}
            </p>
          )}

          <Button size="lg" className="w-full mt-7 min-h-[44px]" onClick={handleTrack} disabled={checking || !reference.trim() || !identity.trim()}>
            <Search size={16} />
            {checking ? "Checking…" : "Check status"}
          </Button>
          <p className="text-xs text-ink-400 text-center mt-3">
            Only you can see your result — both your reference and your identity must match.
          </p>
        </motion.div>

        <p className="text-center text-xs text-ink-400 mt-6">Powered by Submitiv</p>
      </div>
    </div>
  );
}
