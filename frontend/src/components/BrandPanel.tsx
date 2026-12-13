import { useEffect, useState } from "react";
import { Wordmark } from "./ui/Wordmark.js";

function LiveTimestamp() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const date = now.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
  const time = now.toLocaleTimeString(undefined, { hour12: false });

  return (
    <p className="font-mono text-xs tracking-wide text-stone-500 tabular-nums">
      {date} — {time}
    </p>
  );
}

/** Minimalist ink panel beside auth forms. Plain words, no decoration. */
export function BrandPanel() {
  return (
    <div className="hidden lg:flex flex-col justify-between h-full w-full bg-panel-900 text-white px-14 py-14">
      <Wordmark dark className="text-xl" />

      <div className="max-w-sm">
        <h2 className="font-display text-2xl leading-snug">
          Every submission, timestamped the moment it arrives.
        </h2>
        <p className="text-stone-400 text-sm mt-3 leading-relaxed">
          Once the deadline passes, the form locks itself. No exceptions, no edits, no email chains.
        </p>
      </div>

      <div className="flex items-center justify-between">
        <LiveTimestamp />
        <p className="text-xs text-stone-500">Create. Share. Collect. Close.</p>
      </div>
    </div>
  );
}
