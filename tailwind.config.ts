import type { Config } from "tailwindcss";

/**
 * Every colour resolves through a CSS variable defined in globals.css, so the
 * same class names render in light and dark mode. `<alpha-value>` keeps the
 * opacity modifiers (bg-ink/10, border-sage/40) working.
 */
const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        navy: token("navy"),
        "navy-deep": token("navy-deep"),
        "navy-mid": token("navy-mid"),
        academic: token("academic"),
        "academic-soft": token("academic-soft"),
        canvas: token("canvas"),
        surface: token("surface"),
        ink: token("ink"),
        "ink-muted": token("ink-muted"),
        line: token("line"),
        success: token("success"),
        warning: token("warning"),
        danger: token("danger"),
        // Semantic aliases kept so every sub-component inherits the same system
        paper: token("paper"),
        cream: token("cream"),
        crimson: token("crimson"),
        gold: token("gold"),
        sage: token("sage"),
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
        ui: ["var(--font-ui)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "Georgia", "serif"],
      },
    },
  },
  plugins: [],
};

export default config;
