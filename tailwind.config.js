import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Content globs are resolved against the PROCESS cwd, not this file. The dev
// server can be launched from elsewhere (an IDE, a shared launch.json), and a
// relative glob then silently matches nothing — Tailwind generates no classes
// and every custom utility fails to compile. Anchoring to this file's directory
// makes the config independent of where the command was run.
const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [join(here, 'index.html'), join(here, 'src/ui/**/*.{js,jsx}')],
  theme: {
    extend: {
      fontFamily: {
        // Group brand standard.
        sans: ['Lato', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        brand: {
          // Driven by CSS variables so the dashboard picks up whatever
          // group.brandColor is set in dealer.config.json at runtime. Defaults
          // live in src/ui/index.css. See DESIGN.md.
          red: 'var(--brand-color)',
          redDark: 'var(--brand-color-dark)',
          ink: '#14171A',
        },
        good: '#0F7B4F',
        warn: '#B87503',
        bad: '#C0392B',
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.10)',
      },
    },
  },
  plugins: [],
};
