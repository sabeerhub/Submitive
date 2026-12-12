/**
 * Submitiv wordmark — the whole brand. Bold tight Inter, ink on light,
 * white on dark, red dot after the v. No icon mark (Sabeer's choice,
 * 2026-12-12, same direction as Sparks).
 */
export function Wordmark({
  dark = false,
  className = "",
}: {
  /** true when placed on a dark/ink surface */
  dark?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`font-sans font-extrabold tracking-[-0.04em] leading-none select-none ${
        dark ? "text-white" : "text-[#1A0508]"
      } ${className}`}
      aria-label="Submitiv"
    >
      Submitiv<span className="text-primary-500" aria-hidden="true">.</span>
    </span>
  );
}
