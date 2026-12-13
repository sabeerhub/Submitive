import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Wordmark } from "./ui/Wordmark.js";
import { ClockCharacter, type ClockPose } from "./ui/ClockCharacter.js";

/**
 * Shared full-page state: 404, link not found, receipt not found, crash,
 * closed, offline. One clear action, plain words, wordmark always present
 * so the person knows whose page they are on. Red/ink/white only.
 */
export function StatePage({
  icon,
  pose,
  title,
  description,
  action,
  secondaryAction,
}: {
  icon?: ReactNode;
  /** Clock character pose; when set it replaces the icon circle. */
  pose?: ClockPose;
  title: string;
  description: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-paper flex flex-col px-4 py-10">
      <div className="flex justify-center">
        <Link to="/" aria-label="Submitiv home" className="min-h-[44px] flex items-center">
          <Wordmark className="text-2xl" />
        </Link>
      </div>
      <div className="flex-1 flex items-center justify-center">
        <motion.div
          initial={{ opacity: 1, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="text-center max-w-sm w-full"
          role="status"
        >
          {pose ? (
            <div className="flex justify-center mb-2">
              <ClockCharacter pose={pose} size={150} />
            </div>
          ) : (
            <div className="mx-auto h-14 w-14 rounded-full bg-primary-50 text-primary-700 flex items-center justify-center mb-6">
              {icon}
            </div>
          )}
          <h1 className="font-display text-2xl text-ink-900">{title}</h1>
          <p className="text-ink-600 text-sm mt-3 leading-relaxed">{description}</p>
          {action && <div className="mt-7 flex flex-col items-center gap-3">{action}</div>}
          {secondaryAction && <div className="mt-4">{secondaryAction}</div>}
        </motion.div>
      </div>
      <p className="text-center text-xs text-ink-400">Powered by Submitiv</p>
    </div>
  );
}

/**
 * Inline error banner for forms: what happened + one retry action.
 * Ink text with a red edge — errors are never red-on-red brand confusion,
 * and the words carry the meaning, not the colour alone.
 */
export function InlineError({
  message,
  onRetry,
  retryLabel = "Try again",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3 rounded-control border border-stone-200 border-l-4 border-l-primary-600 bg-white px-4 py-3"
    >
      <p className="text-sm text-ink-900 flex-1">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[44px] shrink-0 rounded-control border border-stone-200 px-4 text-sm font-semibold text-ink-900 hover:border-stone-300 hover:bg-stone-50 transition-colors focus-visible:outline-none focus-visible:shadow-focus-ring"
        >
          {retryLabel}
        </button>
      )}
    </div>
  );
}
