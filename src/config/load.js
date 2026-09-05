// Loads and validates dealer.config.json.
//
// This is the one file a new user has to fill in, and most of them are not
// developers. So validation collects EVERY problem and reports them together
// with the fix, rather than failing on the first one and making someone play
// twenty questions with a stack trace.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

// Resolve from this file, never the process cwd — the pipeline and the dev
// server get launched from different directories.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const EXAMPLE_PATH = join(ROOT, 'dealer.config.example.json');
export const DEMO_PATH = join(ROOT, 'dealer.config.demo.json');

// `--demo` (see src/pipeline/build.js) runs the whole pipeline against a
// fictional dealer group, so it reads the committed demo config instead of the
// user's private one. DEALER_CONFIG overrides both for anyone who keeps several.
export const IS_DEMO = process.argv.includes('--demo');
export const CONFIG_PATH = process.env.DEALER_CONFIG
  ? resolve(ROOT, process.env.DEALER_CONFIG)
  : IS_DEMO
    ? DEMO_PATH
    : join(ROOT, 'dealer.config.json');

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.isConfigError = true;
  }
}

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function readConfigFile() {
  if (!existsSync(CONFIG_PATH)) {
    if (CONFIG_PATH !== join(ROOT, 'dealer.config.json')) {
      throw new ConfigError(`No config file at ${CONFIG_PATH}.`);
    }
    throw new ConfigError(
      `No dealer.config.json found.\n\n` +
        `  Create it by copying the example:\n` +
        `    cp dealer.config.example.json dealer.config.json\n\n` +
        `  Then fill it in — SETUP.md walks through where each value comes from.\n` +
        `  The file is gitignored, so your details stay private.`
    );
  }

  const raw = readFileSync(CONFIG_PATH, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (e) {
    // Node reports JSON errors two ways depending on the failure: sometimes
    // "at position N (line L column C)", sometimes just a token snippet with no
    // location at all. Handle both, and fall back to no location rather than
    // printing a wrong one.
    const msg = String(e.message);
    const line =
      msg.match(/line (\d+)/)?.[1] ??
      (() => {
        const offset = Number(msg.match(/position (\d+)/)?.[1]);
        return Number.isFinite(offset) ? String(raw.slice(0, offset).split('\n').length) : null;
      })();
    const where = line ? ` (around line ${line})` : '';
    throw new ConfigError(
      `dealer.config.json is not valid JSON${where}.\n\n` +
        `  ${e.message}\n\n` +
        `  Most common causes: a trailing comma after the last item in a list,\n` +
        `  a missing comma between items, or a smart quote pasted from a document.`
    );
  }
}

export function validateConfig(config) {
  const problems = [];
  const add = (field, msg) => problems.push(`  ${field}\n      ${msg}`);

  // --- group ---
  const group = config.group || {};
  if (!group.name) add('group.name', 'Required. The full group name shown in the dashboard header.');
  if (group.brandColor && !HEX_RE.test(group.brandColor)) {
    add('group.brandColor', `"${group.brandColor}" is not a 6-digit hex color. Use a form like "#C0392B".`);
  }

  // --- inventory source ---
  const inv = config.inventory || {};
  if (!inv.platform) {
    add('inventory.platform', 'Required. Currently supported: "dealercom".');
  } else if (inv.platform !== 'dealercom') {
    add(
      'inventory.platform',
      `"${inv.platform}" is not supported yet. Only "dealercom" ships with a connector.\n` +
        `      See src/connectors/inventory-dealercom.js for the interface to implement for another platform.`
    );
  }
  if (!inv.origin) {
    add('inventory.origin', 'Required. The full https:// address of one of your Dealer.com sites.');
  } else if (!/^https:\/\/[^/]+$/.test(inv.origin)) {
    add('inventory.origin', `"${inv.origin}" should be an origin only — no path or trailing slash. Example: "https://www.example-toyota.com".`);
  }
  if (!inv.siteId) {
    add('inventory.siteId', 'Required. The Dealer.com account slug for that site. SETUP.md shows how to find it.');
  }

  // --- rooftops ---
  const rooftops = Array.isArray(config.rooftops) ? config.rooftops : [];
  if (!rooftops.length) {
    add('rooftops', 'Required. Add at least one rooftop.');
  }

  const seenIds = new Set();
  const seenAccounts = new Set();
  rooftops.forEach((r, i) => {
    const at = `rooftops[${i}]${r.id ? ` ("${r.id}")` : ''}`;

    if (!r.id) add(`${at}.id`, 'Required. A short lowercase key, e.g. "toyota". Used internally and in env var names.');
    else if (!ID_RE.test(r.id)) add(`${at}.id`, `"${r.id}" must be lowercase letters, numbers, and hyphens only.`);
    else if (seenIds.has(r.id)) add(`${at}.id`, `"${r.id}" is used more than once. Each rooftop needs a unique id.`);
    else seenIds.add(r.id);

    if (!r.name) add(`${at}.name`, 'Required. Full store name.');
    if (!r.dealercomAccount) {
      add(`${at}.dealercomAccount`, 'Required. The Dealer.com accountId for this store — this is what joins the inventory feed to the rooftop.');
    } else if (seenAccounts.has(r.dealercomAccount)) {
      add(`${at}.dealercomAccount`, `"${r.dealercomAccount}" is used by more than one rooftop. Vehicles would be attributed to whichever appears first.`);
    } else {
      seenAccounts.add(r.dealercomAccount);
    }

    if (r.domain && !/^https:\/\//.test(r.domain)) {
      add(`${at}.domain`, `"${r.domain}" should start with https:// — it is used to build clickable VDP links.`);
    }
    if (r.ga4PropertyId && !/^\d+$/.test(String(r.ga4PropertyId))) {
      add(
        `${at}.ga4PropertyId`,
        `"${r.ga4PropertyId}" should be the numeric property ID (e.g. "312345678"), not a "G-XXXX" measurement ID.`
      );
    }
  });

  // --- supplemental GA4 ---
  (config.supplementalGa4 || []).forEach((p, i) => {
    const at = `supplementalGa4[${i}]${p.id ? ` ("${p.id}")` : ''}`;
    if (!p.id) add(`${at}.id`, 'Required.');
    if (!p.propertyId) add(`${at}.propertyId`, 'Required — remove the entry if you do not have this property.');
    else if (!/^\d+$/.test(String(p.propertyId))) {
      add(`${at}.propertyId`, `"${p.propertyId}" should be the numeric property ID, not a "G-XXXX" measurement ID.`);
    }
    if (p.propertyId && seenIds.has(p.id)) {
      add(`${at}.id`, `"${p.id}" collides with a rooftop id. Use something distinct.`);
    }
  });

  // Cross-check: the inventory siteId should belong to a configured rooftop.
  // Not fatal — some groups sweep from a site they do not analyze — but it is
  // almost always a typo, so say so.
  const warnings = [];
  if (inv.siteId && seenAccounts.size && !seenAccounts.has(inv.siteId)) {
    warnings.push(
      `inventory.siteId ("${inv.siteId}") does not match any rooftop's dealercomAccount.\n` +
        `      That is allowed, but it is usually a typo. The sweep will still return every\n` +
        `      rooftop the site syndicates; vehicles from unlisted accounts are skipped.`
    );
  }

  if (problems.length) {
    throw new ConfigError(
      `dealer.config.json has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n\n` +
        problems.join('\n\n') +
        `\n\n  Compare against dealer.config.example.json, or see SETUP.md.`
    );
  }

  return { warnings };
}

/** Apply defaults for everything optional. */
function normalize(config) {
  return {
    group: {
      name: config.group.name,
      shortName: config.group.shortName || config.group.name,
      brandColor: config.group.brandColor || '#C0392B',
      font: config.group.font || 'Lato',
    },
    inventory: {
      platform: config.inventory.platform,
      origin: config.inventory.origin,
      siteId: config.inventory.siteId,
      // Dealer.com's widget parameters. Stable across sites, but exposed here
      // so a site with a customized inventory page can override them.
      pageAlias: config.inventory.pageAlias || 'INVENTORY_LISTING_DEFAULT_AUTO_ALL',
      pageId: config.inventory.pageId || 'v9_INVENTORY_SEARCH_RESULTS_AUTO_ALL_V1_1',
      pageSize: config.inventory.pageSize || 100,
      delayMs: config.inventory.delayMs ?? 250,
    },
    rooftops: config.rooftops.map((r) => ({
      id: r.id,
      name: r.name,
      shortName: r.shortName || r.name,
      brands: r.brands || [],
      city: r.city || null,
      dealercomAccount: r.dealercomAccount,
      domain: r.domain || null,
      // An env var still wins, so a shared config can omit property IDs and let
      // each person supply their own: GA4_PROPERTY_TOYOTA overrides "toyota".
      ga4PropertyId:
        process.env[`GA4_PROPERTY_${r.id.toUpperCase().replace(/-/g, '_')}`] || r.ga4PropertyId || null,
      vautoStoreId: r.vautoStoreId || null,
      dealervaultId: r.dealervaultId || null,
    })),
    supplementalGa4: (config.supplementalGa4 || []).map((p) => ({
      id: p.id,
      name: p.name || p.id,
      propertyId:
        process.env[`GA4_PROPERTY_${p.id.toUpperCase().replace(/-/g, '_')}`] || p.propertyId || null,
    })),
  };
}

let cached = null;

export function loadConfig({ reload = false } = {}) {
  if (cached && !reload) return cached;
  const raw = readConfigFile();
  const { warnings } = validateConfig(raw);
  cached = normalize(raw);
  cached.warnings = warnings;
  return cached;
}

export { ConfigError };
