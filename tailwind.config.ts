import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Approved SaiU College Marks Portal Palette
        navy: "#102747",
        "navy-deep": "#0A1930",
        "navy-mid": "#193B64",
        academic: "#2865B5",
        "academic-soft": "#EAF1FA",
        canvas: "#F5F7FA",
        surface: "#FFFFFF",
        ink: "#172235",
        "ink-muted": "#475569",
        line: "#DFE5ED",
        success: "#157347",
        warning: "#92600A",
        danger: "#C62828",
        // Semantic aliases kept so all sub-components inherit the exact approved system
        paper: "#F5F7FA",
        cream: "#EAF1FA",
        crimson: "#C62828",
        gold: "#92600A",
        sage: "#157347",
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};
export default config;
