import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The Tailwind PostCSS plugin discovers tailwind.config.js by walking up from
// the PROCESS cwd. When the dev server is launched from another directory
// (a shared launch.json, an IDE task) it finds no config at all, silently falls
// back to defaults, and every brand utility fails to compile. Pin it explicitly.
const here = dirname(fileURLToPath(import.meta.url));

export default {
  plugins: {
    tailwindcss: { config: join(here, 'tailwind.config.js') },
    autoprefixer: {},
  },
};
