/**
 * Submitiv app icon / secondary mark: ink rounded square, red clock ring
 * with a gap, white check, red deadline dot. Matches assets/submitiv-logo.svg.
 * The primary brand is the Wordmark; use this only where an icon is needed.
 */
export function Logomark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden="true">
      <rect width="512" height="512" rx="116" fill="#1A0508" />
      <path d="M402.6 235.4 A148 148 0 1 1 311.4 118.7" fill="none" stroke="#DC2626" strokeWidth="30" />
      <path
        d="M172 266 L230 324 L348 192"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="46"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="351" cy="143" r="23" fill="#DC2626" />
    </svg>
  );
}
