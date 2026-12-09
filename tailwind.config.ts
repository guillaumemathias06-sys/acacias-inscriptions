import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        club: {
          blue: "var(--club-blue)", deep: "var(--club-blue-deep)", end: "var(--club-blue-end)", ink: "var(--club-ink)",
          muted: "var(--club-muted)", bg: "var(--club-background)", surface: "var(--club-surface)",
          surface2: "var(--club-surface-secondary)", sky: "var(--club-sky)", ice: "var(--club-ice)",
        },
      },
      fontFamily: { heading: "var(--font-heading)", body: "var(--font-body)" },
    },
  },
  plugins: [],
} satisfies Config;
