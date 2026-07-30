// Setup checker.  npm run doctor
//
// Verifies every prerequisite and, where something is wrong, says what to do
// about it. The goal is that a new user never has to read the source to find
// out why a number is missing.
//
// The most useful thing this does: it prints the Dealer.com account slugs the
// live feed actually returns. That is the single hardest value to find by hand,
// and it is what joins vehicles to rooftops in dealer.config.json.

import { existsSync, readdirSync } from 'node:fs';
import { loadConfig, CONFIG_PATH } from '../config/load.js';

const ok = (m) => console.log(`  [32mPASS[0m  ${m}`);
const warn = (m) => console.log(`  [33mWARN[0m  ${m}`);
const bad = (m) => console.log(`  [31mFAIL[0m  ${m}`);
const note = (m) => console.log(`        ${m}`);
const head = (m) => console.log(`\n${m}\n${'-'.repeat(m.length)}`);

let failures = 0;
let warnings = 0;
const fail = (m) => { failures++; bad(m); };
const caution = (m) => { warnings++; warn(m); };

// --- 1. Configuration ------------------------------------------------------

head('1. Configuration');

let config;
try {
  config = loadConfig({ reload: true });
  ok(`dealer.config.json loaded — ${config.group.name}, ${config.rooftops.length} rooftop(s)`);
  for (const w of config.warnings || []) caution(w);
} catch (e) {
  bad(e.isConfigError ? 'dealer.config.json' : 'Unexpected error loading config');
  console.log(`\n${e.message}\n`);
  console.log(`  Config path: ${CONFIG_PATH}\n`);
  process.exit(1);
}

const withGa4 = config.rooftops.filter((r) => r.ga4PropertyId);
if (!withGa4.length) {
  caution('No rooftop has a ga4PropertyId. Inventory and aging will work; demand analysis will not.');
} else if (withGa4.length < config.rooftops.length) {
  const missing = config.rooftops.filter((r) => !r.ga4PropertyId).map((r) => r.id);
  caution(`No ga4PropertyId for: ${missing.join(', ')} — those stores contribute no demand signal.`);
}

// --- 2. Credentials --------------------------------------------------------

head('2. Credentials (.env)');

const { GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_GA4_REFRESH_TOKEN } = process.env;
const haveCreds = GOOGLE_ADS_CLIENT_ID && GOOGLE_ADS_CLIENT_SECRET && GOOGLE_GA4_REFRESH_TOKEN;

let token = null;
if (!haveCreds) {
  const missing = [
    !GOOGLE_ADS_CLIENT_ID && 'GOOGLE_ADS_CLIENT_ID',
    !GOOGLE_ADS_CLIENT_SECRET && 'GOOGLE_ADS_CLIENT_SECRET',
    !GOOGLE_GA4_REFRESH_TOKEN && 'GOOGLE_GA4_REFRESH_TOKEN',
  ].filter(Boolean);
  fail(`Missing in .env: ${missing.join(', ')}`);
  note('Run "cp .env.example .env" and follow SETUP.md step 2 to get a refresh token.');
  note('Did you remember to run with --env-file=.env? "npm run doctor" does this for you.');
} else {
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: GOOGLE_ADS_CLIENT_ID,
        client_secret: GOOGLE_ADS_CLIENT_SECRET,
        refresh_token: GOOGLE_GA4_REFRESH_TOKEN,
        grant_type: 'refresh_token',
      }),
    });
    const body = await res.text();
    if (!res.ok) {
      fail(`Google rejected the credentials (${res.status})`);
      note(body.slice(0, 200));
      note('An "invalid_grant" here usually means the refresh token was revoked or belongs to a different OAuth client.');
    } else {
      token = JSON.parse(body).access_token;
      ok('GA4 access token minted');
    }
  } catch (e) {
    fail(`Could not reach Google: ${e.message}`);
  }
}

// --- 3. GA4 properties -----------------------------------------------------

head('3. GA4 properties');

async function runReport(propertyId, body) {
  const res = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(text);
    err.status = res.status;
    err.missingDimension = /Field (customEvent:[\w.]+) is not a valid dimension/.exec(text)?.[1];
    err.permission = res.status === 403;
    throw err;
  }
  return JSON.parse(text);
}

const dateRanges = [{ startDate: '30daysAgo', endDate: 'yesterday' }];
const targets = [
  ...config.rooftops.filter((r) => r.ga4PropertyId).map((r) => ({ label: r.name, id: r.ga4PropertyId, kind: 'rooftop' })),
  ...config.supplementalGa4.filter((p) => p.propertyId).map((p) => ({ label: p.name, id: p.propertyId, kind: 'supplemental' })),
];

if (!token) {
  caution('Skipped — no access token.');
} else if (!targets.length) {
  caution('Skipped — no property IDs configured.');
} else {
  for (const t of targets) {
    // Basic traffic first: proves the ID is right and we have access.
    let sessions = 0;
    try {
      const r = await runReport(t.id, { dateRanges, metrics: [{ name: 'sessions' }] });
      sessions = Number(r.rows?.[0]?.metricValues?.[0]?.value ?? 0);
      if (!sessions) {
        caution(`${t.label} (${t.id}) — reachable but 0 sessions in 30 days. Is tracking installed?`);
      }
    } catch (e) {
      if (e.permission) {
        fail(`${t.label} (${t.id}) — access denied. The Google account behind the refresh token needs Viewer on this property.`);
      } else {
        fail(`${t.label} (${t.id}) — ${String(e.message).slice(0, 140)}`);
        note('A 400 here usually means the property ID is wrong. Use the numeric ID, not the "G-XXXXXX" measurement ID.');
      }
      continue;
    }

    // Then the ASC vehicle dimension, which is what makes this platform work.
    try {
      const r = await runReport(t.id, {
        dateRanges,
        dimensions: [{ name: 'customEvent:item_id' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { value: 'asc_item_pageview' } } },
        limit: 200,
      });
      const vins = (r.rows || [])
        .map((row) => row.dimensionValues[0].value)
        .filter((v) => v && v !== '(not set)' && v.trim().length === 17);
      if (vins.length) {
        ok(`${t.label} — ${sessions.toLocaleString()} sessions, vehicle-level tracking working`);
      } else {
        caution(`${t.label} — ${sessions.toLocaleString()} sessions, but no VIN-level views found.`);
        note('The item_id dimension exists but is empty. Check that the site emits ASC asc_item_pageview events.');
      }
    } catch (e) {
      if (e.missingDimension) {
        caution(`${t.label} — ${sessions.toLocaleString()} sessions, but "${e.missingDimension.replace('customEvent:', '')}" is not registered.`);
        note('Fix: GA4 Admin > Custom definitions > Create custom dimension.');
        note('     Event-scoped, parameter name "item_id". Data appears within ~24h; it is not retroactive.');
      } else {
        fail(`${t.label} — ${String(e.message).slice(0, 140)}`);
      }
    }
  }
}

// --- 4. Inventory feed -----------------------------------------------------

head('4. Inventory feed');

try {
  const res = await fetch(config.inventory.origin + '/api/widget/ws-inv-data/getInventory', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': `UsedCarIntelligence/0.1 (+${config.inventory.origin}; setup check)`,
      Referer: config.inventory.origin + '/new-inventory/index.htm',
    },
    body: JSON.stringify({
      siteId: config.inventory.siteId,
      locale: 'en_US',
      device: 'DESKTOP',
      pageAlias: config.inventory.pageAlias,
      pageId: config.inventory.pageId,
      windowId: 'inventory-data-bus1',
      widgetName: 'ws-inv-data',
      inventoryParameters: { start: ['0'], pageSize: ['100'] },
      includePricing: true,
      flags: {},
    }),
  });

  if (!res.ok) {
    fail(`Feed returned ${res.status} from ${config.inventory.origin}`);
    note('Check inventory.origin is one of your Dealer.com sites, with no trailing slash.');
  } else {
    const data = await res.json();
    const total = data.pageInfo?.totalCount ?? 0;
    const rows = data.inventory || [];

    if (!rows.length) {
      fail('Feed responded but returned no vehicles.');
      note(`Check inventory.siteId ("${config.inventory.siteId}") — it must be the Dealer.com account slug for that site.`);
    } else {
      ok(`Feed responding — ${total} vehicles available`);

      // The payoff: which account slugs actually appear, and do they match config?
      const counts = new Map();
      for (const v of rows) counts.set(v.accountId, (counts.get(v.accountId) || 0) + 1);
      const configured = new Set(config.rooftops.map((r) => r.dealercomAccount));

      console.log('');
      note('Account slugs in this sample (use these as dealercomAccount):');
      for (const [account, n] of [...counts].sort((a, b) => b[1] - a[1])) {
        const known = configured.has(account);
        const mark = known ? '[32mconfigured[0m' : '[33mNOT in your config[0m';
        note(`  ${String(n).padStart(4)}  ${account}  ${mark}`);
      }
      console.log('');

      const unconfigured = [...counts.keys()].filter((a) => !configured.has(a));
      if (unconfigured.length) {
        caution(`${unconfigured.length} account slug(s) in the feed are not in dealer.config.json.`);
        note('Those vehicles are skipped. Add a rooftop for each store you want analyzed.');
      }

      const unseen = [...configured].filter((a) => !counts.has(a));
      if (unseen.length) {
        // Only a sample of 100, so absence is not proof — say so rather than crying wolf.
        note(`Not in this 100-vehicle sample (may still be fine): ${unseen.join(', ')}`);
      }
    }
  }
} catch (e) {
  fail(`Could not reach the inventory feed: ${e.message}`);
}

// --- 5. Optional vendor feeds ---------------------------------------------

head('5. vAuto and DealerVault');

const csvCount = (dir) => {
  try {
    return readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.csv')).length;
  } catch {
    return null;
  }
};

for (const [name, mode, dir, envVar] of [
  ['vAuto', process.env.VAUTO_MODE || 'synthetic', 'data/vauto', 'VAUTO_MODE'],
  ['DealerVault', process.env.DEALERVAULT_MODE || 'synthetic', 'data/dealervault', 'DEALERVAULT_MODE'],
]) {
  if (mode === 'csv') {
    const n = csvCount(dir);
    if (n === null) fail(`${name}: ${envVar}=csv but ${dir}/ does not exist.`);
    else if (n === 0) fail(`${name}: ${envVar}=csv but no .csv files in ${dir}/`);
    else ok(`${name}: ${n} CSV file(s) in ${dir}/`);
  } else if (mode === 'synthetic') {
    caution(`${name}: running in synthetic mode — gross, ROI, and turn are MODELED, not real.`);
  } else {
    caution(`${name}: mode "${mode}" is not implemented. Use "csv".`);
  }
}

// --- Summary ---------------------------------------------------------------

console.log('');
if (failures) {
  console.log(`[31m${failures} failure(s)[0m and ${warnings} warning(s). Fix the failures, then run "npm run doctor" again.\n`);
  process.exit(1);
}
if (warnings) {
  console.log(`[32mReady to run.[0m ${warnings} warning(s) above — none block you.\n`);
  console.log('  Next:  npm run build:data  &&  npm run dev\n');
  process.exit(0);
}
console.log('[32mEverything checks out.[0m\n');
console.log('  Next:  npm run build:data  &&  npm run dev\n');
