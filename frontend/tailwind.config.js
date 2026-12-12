/** @type {import('tailwindcss').Config} */

// ---------------------------------------------------------------------------
// Submitiv Design System — tokens only. Component-level decisions live in
// src/components/ui/*. The identity here is deliberate: a "ledger" aesthetic
// (precise hairlines, tabular timestamps, a white surface, ink-ink + Deep Red Blue) rather than a generic light-blue
// SaaS gradient look. See src/styles/globals.css for motion/elevation CSS
// custom properties that pair with these tokens.
// ---------------------------------------------------------------------------

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Submitiv Red #DC2626 is the one brand color (Sabeer, 2026-12-12);
        // tints/shades below are derived from it only.
        primary: {
          50: "#fef2f2",
          100: "#fee2e2",
          200: "#fecaca",
          300: "#fca5a5",
          400: "#f87171",
          500: "#ef4444",
          600: "#DC2626",
          700: "#b91c1c",
          800: "#991b1b",
          900: "#7f1d1d",
        },
        success: { 50: "#f0fdf4", 500: "#22c55e", 600: "#16a34a" },
        warning: { 50: "#fffbeb", 500: "#f59e0b", 600: "#d97706" },
        danger: { 50: "#fef2f2", 500: "#ef4444", 600: "#dc2626" },

        // Warm paper surface — not stark #fff — the base canvas the whole
        // product sits on. Cards use pure white to lift off this base.
        paper: "#FFFFFF",
        surface: "#ffffff",

        panel: { 900: "#1A0508", 800: "#2A0A0E", 700: "#3D1218" },

        ink: {
          900: "#1A0508",
          700: "#3D2A2D",
          600: "#57464A",
          400: "#7A6A6E",
          300: "#D8CDCF",
        },
      },

      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["\"Source Serif 4\"", "ui-serif", "Georgia", "serif"],
        mono: ["\"IBM Plex Mono\"", "ui-monospace", "SFMono-Regular", "monospace"],
      },

      // One standard type scale (Apple-adapted for web density):
      // caption 11 / footnote 13 / subhead 15 / body 17 / title 20-28 / large 34+
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.02em" }],
        xs: ["0.8125rem", { lineHeight: "1.125rem" }],
        sm: ["0.9375rem", { lineHeight: "1.375rem" }],
        base: ["1.0625rem", { lineHeight: "1.625rem" }],
        lg: ["1.125rem", { lineHeight: "1.75rem" }],
        xl: ["1.25rem", { lineHeight: "1.75rem" }],
        "2xl": ["1.5rem", { lineHeight: "2rem" }],
        "3xl": ["1.75rem", { lineHeight: "2.25rem" }],
        "4xl": ["2.125rem", { lineHeight: "2.625rem" }],
        "5xl": ["2.5rem", { lineHeight: "3rem" }],
        "6xl": ["3rem", { lineHeight: "3.5rem" }],
      },

      borderRadius: {
        control: "10px",
        card: "18px",
        panel: "26px",
      },

      boxShadow: {
        // Named by elevation level, not by vibe — keeps usage consistent.
        xs: "0 1px 2px rgba(15, 23, 42, 0.05)",
        sm: "0 1px 2px rgba(15,23,42,0.04), 0 4px 10px rgba(15, 23, 42, 0.05)",
        md: "0 2px 4px rgba(15,23,42,0.04), 0 10px 24px rgba(15, 23, 42, 0.07)",
        lg: "0 4px 10px rgba(15,23,42,0.05), 0 20px 48px rgba(15, 23, 42, 0.10)",
        "focus-ring": "0 0 0 4px rgba(220, 38, 38, 0.16)",
      },

      transitionTimingFunction: {
        signature: "cubic-bezier(0.16, 1, 0.3, 1)", // the one easing curve, used everywhere
      },
      transitionDuration: {
        fast: "120ms",
        base: "200ms",
        slow: "420ms",
      },

      keyframes: {
        "fade-up": { "0%": { opacity: 0, transform: "translateY(6px)" }, "100%": { opacity: 1, transform: "translateY(0)" } },
        "scale-in": { "0%": { opacity: 0, transform: "scale(0.97)" }, "100%": { opacity: 1, transform: "scale(1)" } },
        shimmer: { "0%": { backgroundPosition: "-400px 0" }, "100%": { backgroundPosition: "400px 0" } },
      },
      animation: {
        "fade-up": "fade-up 0.42s cubic-bezier(0.16, 1, 0.3, 1) both",
        "scale-in": "scale-in 0.28s cubic-bezier(0.16, 1, 0.3, 1) both",
        shimmer: "shimmer 1.6s infinite linear",
      },
    },
  },
  plugins: [],
};
