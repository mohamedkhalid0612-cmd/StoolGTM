// Tailwind CSS 4 PostCSS plugin (Next.js docs: app/getting-started/css).
// NOTE: root config files are coordinator-owned; this file was missing and the theme cannot compile without it.
// Added by WS-FE as a minimal, flagged deviation (see ERR-FE-001). Coordinator may keep or replace it.
const config = {
  plugins: { "@tailwindcss/postcss": {} },
};

export default config;
