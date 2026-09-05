// Single-file export. Folds the built dashboard and one data payload into a
// standalone .html that opens from a file:// URL — nothing to serve, nothing to
// fetch, so it can be emailed or dropped in a chat.
//
//   npm run build:demo && npm run build && node src/pipeline/export-html.js
//   node src/pipeline/export-html.js --data data/latest.json --out exports/lot.html
//
// Inlines the script and stylesheet Vite emitted and injects the payload as
// `window.__UCI_DATA__`, which App.jsx prefers over fetching /data.json.
// The Google Font still loads from the network when there is one and falls back
// to the system stack when there is not.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};

const DIST = join(ROOT, 'dist');
const DATA = resolve(ROOT, flag('data', 'public/data.json'));
const OUT = resolve(ROOT, flag('out', 'demo/used-car-intelligence-demo.html'));

async function readAsset(href) {
  return readFile(join(DIST, href.replace(/^\.?\//, '')), 'utf8');
}

// A "</script>" anywhere inside inlined JS or JSON ends the tag early. Break the
// sequence in a way that is a no-op for both languages.
//
// Every replace() below takes a function replacer on purpose: a minified React
// bundle is full of "$&" and "$'" sequences that a string replacer would expand.
const scriptSafe = (s) => s.replace(/<\/script/gi, '<\\/script');
const jsonSafe = (s) => s.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

async function main() {
  let html;
  try {
    html = await readFile(join(DIST, 'index.html'), 'utf8');
  } catch {
    throw new Error('No dist/index.html. Run `npm run build` first.');
  }

  let payload;
  try {
    payload = await readFile(DATA, 'utf8');
    JSON.parse(payload); // validate before embedding
  } catch (e) {
    throw new Error(`Could not read a data payload at ${DATA}: ${e.message}. Run \`npm run build:data\` (or build:demo).`);
  }

  // Stylesheets -> <style>
  for (const m of [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/g)]) {
    const css = await readAsset(m[1]);
    html = html.replace(m[0], () => `<style>\n${css}\n</style>`);
  }
  // Module scripts -> inline modules. Inline modules run fine from file://;
  // the crossorigin attribute only matters for fetched ones.
  for (const m of [...html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"[^>]*><\/script>/g)]) {
    const js = scriptSafe(await readAsset(m[1]));
    html = html.replace(m[0], () => `<script type="module">\n${js}\n</script>`);
  }
  // Vite's modulepreload hints point at files that no longer exist.
  html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>\s*/g, '');

  const data = JSON.parse(payload);
  const title = `Used Car Intelligence — ${data.branding?.name ?? ''}`.trim();
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);

  // The payload goes in before the module script so it is defined when React mounts.
  const inject = `<script>window.__UCI_DATA__ = ${jsonSafe(JSON.stringify(data))};</script>\n`;
  html = html.replace('<script type="module">', () => `${inject}<script type="module">`);

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, html);
  const kb = Math.round(Buffer.byteLength(html) / 1024);
  console.log(`\n  -> ${OUT}  (${kb} KB, ${data.sources?.inventory?.units ?? '?'} units, ${data.rooftops?.length ?? '?'} rooftops)\n`);
}

main().catch((e) => {
  console.error('\nExport failed:', e.message);
  process.exit(1);
});
