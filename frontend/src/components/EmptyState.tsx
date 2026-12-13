import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { ClockCharacter, type ClockPose } from "./ui/ClockCharacter.js";

export function EmptyState({
  // Kept for call-site compatibility; the clock character is the visual now.
  icon: _icon,
  pose = "empty",
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  pose?: ClockPose;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 1, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-col items-center justify-center text-center py-20 px-6 rounded-card border border-dashed border-stone-200"
    >
      <ClockCharacter pose={pose} size={118} className="mb-1" />
      <h3 className="font-semibold text-ink-900">{title}</h3>
      <p className="text-sm text-ink-600 mt-1.5 max-w-sm">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </motion.div>
  );
}
