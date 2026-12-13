/**
 * Submitiv clock character — hand-built vector, no AI image.
 * One friendly round deadline clock, pose per state. Red/ink/white only,
 * simple shapes, gentle bob that respects prefers-reduced-motion (global
 * CSS already stills animation for those users). The cartoon supports the
 * message; it never replaces the words or the action.
 */
export type ClockPose =
  | "lost"
  | "closed"
  | "offline"
  | "empty"
  | "error"
  | "success"
  | "duplicate"
  | "file";

const INK = "#1A0508";
const RED = "#DC2626";
const WHITE = "#FFFFFF";
const SOFT = "#FEE2E2";

export function ClockCharacter({
  pose = "empty",
  size = 132,
  className = "",
}: {
  pose?: ClockPose;
  size?: number;
  className?: string;
}) {
  const sleepy = pose === "closed";
  const happy = pose === "success";
  const dizzy = pose === "offline";
  const worried = pose === "error" || pose === "file";

  return (
    <svg
      viewBox="0 0 200 190"
      width={size}
      height={(size * 190) / 200}
      role="img"
      aria-label={`Submitiv clock character, ${pose}`}
      className={`clock-bob ${className}`}
    >
      <style>{`
        .clock-bob { animation: clock-bob 3.2s ease-in-out infinite; transform-origin: 50% 90%; }
        @keyframes clock-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        @media (prefers-reduced-motion: reduce) { .clock-bob { animation: none; } }
      `}</style>

      {/* ground shadow */}
      <ellipse cx="100" cy="176" rx="46" ry="7" fill={INK} opacity="0.08" />

      {/* legs + feet */}
      <path d="M84 140 v22 M116 140 v22" stroke={INK} strokeWidth="6" strokeLinecap="round" />
      <path d="M72 166 h24 M104 166 h24" stroke={INK} strokeWidth="7" strokeLinecap="round" />

      {/* arms (behind body edges) */}
      {pose === "empty" ? (
        <>
          <path d="M48 104 q-8 18 12 26" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <path d="M152 104 q8 18 -12 26" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
        </>
      ) : pose === "success" ? (
        <>
          <path d="M50 96 q-22 -14 -18 -34" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <path d="M150 96 q22 -14 18 -34" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <circle cx="32" cy="58" r="6" fill={INK} />
          <circle cx="168" cy="58" r="6" fill={INK} />
        </>
      ) : (
        <>
          <path d="M48 102 q-20 6 -24 24" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <circle cx="24" cy="130" r="6" fill={INK} />
          {pose !== "lost" && pose !== "duplicate" && pose !== "file" && (
            <>
              <path d="M152 102 q20 6 24 24" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
              <circle cx="176" cy="130" r="6" fill={INK} />
            </>
          )}
        </>
      )}

      {/* antenna for offline */}
      {pose === "offline" && (
        <>
          <path d="M100 34 V16" stroke={INK} strokeWidth="5" strokeLinecap="round" />
          <circle cx="100" cy="12" r="6" fill={WHITE} stroke={INK} strokeWidth="4" />
          <path d="M92 4 l16 16 M108 4 L92 20" stroke={RED} strokeWidth="4" strokeLinecap="round" transform="translate(0,-2)" />
        </>
      )}

      {/* body: the clock */}
      <circle cx="100" cy="90" r="56" fill={WHITE} stroke={INK} strokeWidth="5" />
      <path d="M100 34 a56 56 0 0 1 48 28" fill="none" stroke={RED} strokeWidth="7" strokeLinecap="round" />
      {/* tick marks */}
      <path d="M100 44 v7 M100 129 v7 M50 90 h7 M143 90 h7" stroke={INK} strokeWidth="4" strokeLinecap="round" opacity="0.35" />
      {/* clock hands, small, between the eyes */}
      <path d="M100 90 V72 M100 90 l13 8" stroke={RED} strokeWidth="5" strokeLinecap="round" />
      <circle cx="100" cy="90" r="4.5" fill={INK} />

      {/* cheeks */}
      <circle cx="68" cy="102" r="7" fill={SOFT} />
      <circle cx="132" cy="102" r="7" fill={SOFT} />

      {/* eyes */}
      {sleepy || happy ? (
        <>
          <path d="M70 78 q8 -7 16 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
          <path d="M114 78 q8 -7 16 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
        </>
      ) : dizzy ? (
        <>
          <path d="M70 72 l14 12 M84 72 L70 84" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
          <path d="M116 72 l14 12 M130 72 l-14 12" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={pose === "lost" ? 82 : 78} cy="78" r="5.5" fill={INK} />
          <circle cx={pose === "lost" ? 126 : 122} cy="78" r="5.5" fill={INK} />
          {worried && (
            <>
              <path d="M68 64 l18 6" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
              <path d="M132 64 l-18 6" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
            </>
          )}
        </>
      )}

      {/* mouth */}
      {happy ? (
        <path d="M86 106 q14 14 28 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
      ) : sleepy ? (
        <circle cx="100" cy="110" r="5" fill="none" stroke={INK} strokeWidth="4" />
      ) : pose === "lost" || dizzy ? (
        <circle cx="100" cy="109" r="6" fill={INK} />
      ) : worried ? (
        <path d="M88 114 q12 -8 24 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
      ) : (
        <path d="M89 107 q11 9 22 0" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" />
      )}

      {/* state props */}
      {pose === "lost" && (
        <g>
          <path d="M150 102 q20 2 24 20" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <circle cx="166" cy="116" r="20" fill={WHITE} fillOpacity="0.55" stroke={RED} strokeWidth="6" />
          <path d="M180 132 l14 16" stroke={INK} strokeWidth="7" strokeLinecap="round" />
          <text x="30" y="52" fontSize="30" fontWeight="800" fill={RED} fontFamily="Inter, sans-serif">?</text>
        </g>
      )}
      {pose === "closed" && (
        <g>
          <text x="148" y="44" fontSize="24" fontWeight="800" fill={INK} fontFamily="Inter, sans-serif">z</text>
          <text x="164" y="30" fontSize="32" fontWeight="800" fill={RED} fontFamily="Inter, sans-serif">Z</text>
          <rect x="66" y="128" width="68" height="24" rx="7" fill={INK} />
          <text x="100" y="145" textAnchor="middle" fontSize="13" fontWeight="700" fill={WHITE} fontFamily="Inter, sans-serif" letterSpacing="1.5">CLOSED</text>
        </g>
      )}
      {pose === "offline" && (
        <g>
          <path d="M158 122 q18 10 10 28" fill="none" stroke={INK} strokeWidth="5" strokeLinecap="round" strokeDasharray="2 8" />
          <rect x="158" y="148" width="18" height="14" rx="4" fill={WHITE} stroke={INK} strokeWidth="4" />
          <path d="M163 148 v-8 M171 148 v-8" stroke={INK} strokeWidth="4" strokeLinecap="round" />
        </g>
      )}
      {pose === "empty" && (
        <g>
          <path d="M56 128 h88 l-6 32 H62 Z" fill={WHITE} stroke={INK} strokeWidth="5" strokeLinejoin="round" />
          <path d="M56 128 l-14 -10 M144 128 l14 -10" stroke={INK} strokeWidth="5" strokeLinecap="round" />
          <path d="M84 142 h32" stroke={RED} strokeWidth="5" strokeLinecap="round" />
        </g>
      )}
      {pose === "error" && (
        <g>
          <circle cx="162" cy="52" r="17" fill={RED} />
          <text x="162" y="61" textAnchor="middle" fontSize="24" fontWeight="800" fill={WHITE} fontFamily="Inter, sans-serif">!</text>
        </g>
      )}
      {pose === "success" && (
        <g>
          <circle cx="152" cy="132" r="22" fill={RED} stroke={WHITE} strokeWidth="4" />
          <path d="M141 132 l8 8 l15 -16" fill="none" stroke={WHITE} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
      {pose === "duplicate" && (
        <g>
          <path d="M150 102 q18 4 20 22" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <rect x="146" y="104" width="34" height="44" rx="5" fill={SOFT} stroke={INK} strokeWidth="4" transform="rotate(10 163 126)" />
          <rect x="138" y="98" width="34" height="44" rx="5" fill={WHITE} stroke={INK} strokeWidth="4" transform="rotate(-4 155 120)" />
          <path d="M146 114 h18 M146 126 h18" stroke={RED} strokeWidth="4" strokeLinecap="round" />
        </g>
      )}
      {pose === "file" && (
        <g>
          <path d="M150 102 q18 4 20 22" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <path d="M142 98 h26 l12 12 v38 h-38 Z" fill={WHITE} stroke={INK} strokeWidth="4" strokeLinejoin="round" />
          <path d="M168 98 v12 h12" fill="none" stroke={INK} strokeWidth="4" strokeLinejoin="round" />
          <path d="M152 122 l16 16 M168 122 l-16 16" stroke={RED} strokeWidth="5" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}
