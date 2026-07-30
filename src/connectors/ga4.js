// Website demand from GA4.
//
// The group's Dealer.com sites emit ASC (Automotive Standards Council) events
// with vehicle parameters registered as custom dimensions. Verified 2026-07-30
// on the Toyota property:
//
//   asc_item_pageview        + customEvent:item_id  -> item_id IS THE VIN (lowercased)
//   asc_form_submission_sales                       -> leads, attributable to a model
//   asc_click_to_call                               -> phone intent
//   pagePathPlusQueryString on /*-inventory/index.htm -> SRP filter selections
//
// Three demand signals come out of this, and they answer different questions:
//
//   1. VIN-level views  -> is THIS car getting attention? (pricing vs exposure)
//   2. Model-level views + leads -> which models convert, not just attract
//   3. SRP filter demand -> what shoppers ask for that WE DO NOT STOCK.
//      Signal 3 is the one vAuto structurally cannot see, because a car we never
//      bought has no VDP, no impressions, and no market-days-supply row.

import { ROOFTOPS, SUPPLEMENTAL_GA4 } from '../config/rooftops.js';


const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATA_API = 'https://analyticsdata.googleapis.com/v1beta';

// GA4 returns "(not set)" for events fired before the ASC layer populated, and
// empty strings on some element events. Both are noise, not a vehicle.
const isBlank = (v) => !v || v === '(not set)' || v.trim() === '';

/** "Grand Highlander Hybrid" and "grandhighlanderhybrid" must collapse to one key. */
export const modelKey = (make, model) =>
  `${String(make || '').toLowerCase().replace(/[^a-z0-9]/g, '')}|${String(model || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`;

async function accessToken() {
  const { GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_GA4_REFRESH_TOKEN } = process.env;
  if (!GOOGLE_ADS_CLIENT_ID || !GOOGLE_ADS_CLIENT_SECRET || !GOOGLE_GA4_REFRESH_TOKEN) {
    throw new Error(
      'GA4 credentials missing. Need GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_GA4_REFRESH_TOKEN.'
    );
  }
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: GOOGLE_ADS_CLIENT_ID,
      client_secret: GOOGLE_ADS_CLIENT_SECRET,
      refresh_token: GOOGLE_GA4_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) throw new Error(`GA4 OAuth failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).access_token;
}

/**
 * A property that has not registered the ASC parameters as custom dimensions
 * rejects `customEvent:item_id` outright. That is a GA4 admin configuration gap,
 * not a transient failure, so it gets its own error type and a fix instruction
 * rather than a wall of API JSON.
 */
export class MissingDimensionError extends Error {
  constructor(propertyId, dimension) {
    super(
      `GA4 property ${propertyId} has no custom dimension registered for "${dimension}". ` +
        `Register it in GA4 Admin > Custom definitions (event-scoped, parameter "${dimension.replace('customEvent:', '')}") ` +
        `to make vehicle-level traffic visible on this property.`
    );
    this.name = 'MissingDimensionError';
    this.propertyId = propertyId;
    this.dimension = dimension;
    this.isConfigGap = true;
  }
}

async function runReport(propertyId, token, body) {
  const res = await fetch(`${DATA_API}/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    const missing = text.match(/Field (customEvent:[\w.]+) is not a valid dimension/);
    if (missing) throw new MissingDimensionError(propertyId, missing[1]);
    throw new Error(`GA4 ${propertyId} ${res.status}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

/**
 * GA4 caps a report at `limit` rows per call, so anything vehicle-level has to
 * be paged. A busy rooftop runs ~2,500 distinct VINs viewed in 30 days.
 */
async function runPaged(propertyId, token, body, pageSize = 5000, maxRows = 50000) {
  const rows = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const res = await runReport(propertyId, token, { ...body, limit: pageSize, offset });
    rows.push(...(res.rows || []));
    if (rows.length >= (res.rowCount ?? 0) || !res.rows?.length) break;
  }
  return rows;
}

const eventFilter = (name) => ({ filter: { fieldName: 'eventName', stringFilter: { value: name } } });
const num = (row, i = 0) => Number(row.metricValues?.[i]?.value ?? 0);
const dim = (row, i) => row.dimensionValues?.[i]?.value ?? '';

/** VIN-level VDP views for one property. */
async function vinViews(propertyId, token, dateRanges) {
  const rows = await runPaged(propertyId, token, {
    dateRanges,
    dimensions: [{ name: 'customEvent:item_id' }],
    metrics: [{ name: 'eventCount' }],
    dimensionFilter: eventFilter('asc_item_pageview'),
    orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
  });
  const out = new Map();
  for (const r of rows) {
    const id = dim(r, 0);
    if (isBlank(id)) continue;
    // item_id is the VIN in lowercase; canonicalize to uppercase to match inventory.
    const vin = id.trim().toUpperCase();
    if (vin.length !== 17) continue; // guards against stock numbers slipping in
    out.set(vin, (out.get(vin) || 0) + num(r));
  }
  return out;
}

/** Model-level views and leads for one property. */
async function modelDemand(propertyId, token, dateRanges) {
  const dimensions = [
    { name: 'customEvent:item_make' },
    { name: 'customEvent:item_model' },
    { name: 'customEvent:item_condition' },
  ];
  const metrics = [{ name: 'eventCount' }];

  const [views, leads, calls] = await Promise.all([
    runPaged(propertyId, token, { dateRanges, dimensions, metrics, dimensionFilter: eventFilter('asc_item_pageview') }),
    runPaged(propertyId, token, { dateRanges, dimensions, metrics, dimensionFilter: eventFilter('asc_form_submission_sales') }),
    runPaged(propertyId, token, { dateRanges, dimensions, metrics, dimensionFilter: eventFilter('asc_click_to_call') }),
  ]);

  const out = new Map();
  const absorb = (rows, field) => {
    for (const r of rows) {
      const make = dim(r, 0), model = dim(r, 1), condition = dim(r, 2);
      if (isBlank(make) || isBlank(model)) continue;
      const key = modelKey(make, model);
      if (!out.has(key)) out.set(key, { key, make, model, vdpViews: 0, leads: 0, calls: 0, conditions: new Set() });
      const rec = out.get(key);
      rec[field] += num(r);
      if (!isBlank(condition)) rec.conditions.add(condition);
    }
  };
  absorb(views, 'vdpViews');
  absorb(leads, 'leads');
  absorb(calls, 'calls');

  return [...out.values()].map((r) => ({ ...r, conditions: [...r.conditions] }));
}

/**
 * SRP filter demand — what shoppers filtered for.
 *
 * This is the unmet-demand channel. A shopper who filters `make=Ford` on the
 * Toyota site is telling us about a car we may not own. Paging/sorting params
 * are stripped so `?start=48` does not masquerade as demand.
 */
async function srpDemand(propertyId, token, dateRanges) {
  const rows = await runPaged(
    propertyId,
    token,
    {
      dateRanges,
      dimensions: [{ name: 'pagePathPlusQueryString' }],
      metrics: [{ name: 'screenPageViews' }],
      dimensionFilter: {
        filter: {
          fieldName: 'pagePathPlusQueryString',
          stringFilter: { matchType: 'CONTAINS', value: 'inventory/index.htm?' },
        },
      },
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
    },
    5000,
    20000
  );

  const out = new Map();
  for (const r of rows) {
    const path = dim(r, 0);
    const qs = path.slice(path.indexOf('?') + 1);
    const params = new URLSearchParams(qs);
    const make = params.get('make');
    const model = params.get('model');
    // A filter with neither make nor model is a sort, a page, or a price slider.
    if (!make && !model) continue;
    const isUsed = path.startsWith('/used-') || params.get('compositeType') === 'preowned';
    const key = `${modelKey(make, model)}|${isUsed ? 'used' : 'new'}`;
    if (!out.has(key)) {
      out.set(key, { key: modelKey(make, model), make: make || null, model: model || null, isUsed, views: 0 });
    }
    out.get(key).views += num(r);
  }
  return [...out.values()];
}

/** On-site search terms — the rawest statement of intent we get. */
async function searchTerms(propertyId, token, dateRanges) {
  const rows = await runPaged(
    propertyId,
    token,
    {
      dateRanges,
      dimensions: [{ name: 'searchTerm' }],
      metrics: [{ name: 'eventCount' }],
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
    },
    1000,
    2000
  );
  return rows
    .map((r) => ({ term: dim(r, 0), count: num(r) }))
    .filter((r) => !isBlank(r.term) && r.term.length > 1);
}

/**
 * Pull demand for every rooftop plus the supplemental properties.
 *
 * Supplemental properties (Pre-Owned site, group site) carry VIN views for cars
 * that live at a rooftop. Their VIN counts are merged into the same map so a
 * unit shopped on rustydrewing.com is not scored as invisible. Their model and
 * SRP demand is kept separate under `supplemental` to avoid double-counting a
 * store's own demand share.
 */
export async function fetchDemand({ days = 30, onProgress } = {}) {
  const token = await accessToken();
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }];

  const byVin = new Map();
  const byRooftop = {};
  const errors = [];
  const configGaps = [];
  const unconfigured = [];

  const record = (id, name, e) => {
    if (e.isConfigGap) configGaps.push({ id, name, propertyId: e.propertyId, dimension: e.dimension, fix: e.message });
    else errors.push({ rooftop: id, error: e.message });
  };

  for (const rooftop of ROOFTOPS) {
    // A rooftop with no GA4 property configured is not an error — it just has no
    // demand signal. Record it as unconfigured so the pipeline reports "not set
    // up" rather than presenting it as a store nobody visits.
    if (!rooftop.ga4PropertyId) {
      unconfigured.push({ id: rooftop.id, name: rooftop.name });
      byRooftop[rooftop.id] = { models: [], srp: [], searchTerms: [], vinCount: 0, unconfigured: true };
      continue;
    }
    onProgress?.(rooftop.name);
    try {
      const [vins, models, srp, terms] = await Promise.all([
        vinViews(rooftop.ga4PropertyId, token, dateRanges),
        modelDemand(rooftop.ga4PropertyId, token, dateRanges),
        srpDemand(rooftop.ga4PropertyId, token, dateRanges),
        searchTerms(rooftop.ga4PropertyId, token, dateRanges),
      ]);
      for (const [vin, views] of vins) byVin.set(vin, (byVin.get(vin) || 0) + views);
      byRooftop[rooftop.id] = { models, srp, searchTerms: terms, vinCount: vins.size };
    } catch (e) {
      record(rooftop.id, rooftop.name, e);
      // SRP demand does not depend on custom dimensions, so a property missing
      // the ASC registration can still contribute unmet-demand signal. Retry
      // just that piece rather than writing the whole rooftop off.
      let srp = [];
      try { srp = await srpDemand(rooftop.ga4PropertyId, token, dateRanges); } catch { /* leave empty */ }
      byRooftop[rooftop.id] = { models: [], srp, searchTerms: [], vinCount: 0, degraded: true, reason: e.message };
    }
  }

  const supplemental = [];
  for (const prop of SUPPLEMENTAL_GA4) {
    if (!prop.propertyId) {
      unconfigured.push({ id: prop.id, name: prop.name });
      continue;
    }
    onProgress?.(prop.name);
    try {
      const vins = await vinViews(prop.propertyId, token, dateRanges);
      for (const [vin, views] of vins) byVin.set(vin, (byVin.get(vin) || 0) + views);
      supplemental.push({ id: prop.id, name: prop.name, vinCount: vins.size });
    } catch (e) {
      record(prop.id, prop.name, e);
      supplemental.push({ id: prop.id, name: prop.name, vinCount: 0, degraded: true });
    }
  }

  return {
    byVin, byRooftop, supplemental, windowDays: days,
    errors, configGaps, unconfigured,
    fetchedAt: new Date().toISOString(),
  };
}
