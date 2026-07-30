// Scoring and buy-plan engine.
//
// Three outputs, in order of how often a manager will look at them:
//
//   scoreRooftop()  the daily number — one 0-100 health score per store, with
//                   its five components exposed so a bad grade is explainable
//   buildBuyPlan()  the weekly decision — which segments to buy, hold, or stop
//   diagnoseVins()  the unit-level work list — which specific cars need action
//                   today, and whether the fix is price or exposure
//
// Nothing here reads I/O. Feed it inventory, deals, and demand; get judgements.

import {
  TARGETS, HEALTH_WEIGHTS, BUY_PLAN_WEIGHTS, DEMAND_WEIGHTS,
  actionForScore, diagnose, bandForAge,
} from '../config/thresholds.js';
import {
  round, median, ageDistribution, daysSupply, turnRate, grossStats, avgDaysToSell,
  inventoryRoi, attentionIndex, viewsPerDay, demandAlignment, toShares,
  merchandisingScore, scale, scaleBanded, retailDeals, dealsInWindow, share,
} from './metrics.js';

export const segmentKey = (make, model) =>
  `${String(make || '').toLowerCase().replace(/[^a-z0-9]/g, '')}|${String(model || '')
    .toLowerCase().replace(/[^a-z0-9]/g, '')}`;

// GA4 lowercases every ASC parameter, so a segment we do not stock arrives as
// "bmw x5 phev". Title-casing alone yields "Bmw X5 Phev"; automotive naming is
// full of acronyms and trim codes that must stay upper.
const ACRONYMS = new Set([
  'bmw', 'gmc', 'gt', 'gti', 'phev', 'ev', 'awd', 'fwd', 'rwd', '4wd', '4x4', 'xle', 'xse', 'se',
  'le', 'trd', 'srt', 'amg', 'suv', 'hd', 'st', 'rs', 'ls', 'lt', 'ltz', 'sle', 'slt', 'at4',
  'x5', 'x3', 'x7', 'q5', 'q7', 'crv', 'cx5', 'mr2', 'esv', 'xl', 'xlt', 'trx', 'gx', 'lx', 'rx',
]);

const titleCase = (s) =>
  String(s || '')
    .split(/[\s-]+/)
    .map((w) => {
      if (!w) return w;
      if (ACRONYMS.has(w.toLowerCase())) return w.toUpperCase();
      // German-market convention: digits then a single letter, as in 228i, 540i,
      // 430i. The suffix stays lowercase.
      if (/^\d+[a-z]$/i.test(w)) return w.slice(0, -1) + w.slice(-1).toLowerCase();
      // Short alphanumeric trim codes read better upper: F150, X5, AT4, 1500.
      // Longer ones are GA4 running words together ("4runnerhybrid") and would
      // only look worse shouted.
      if (/\d/.test(w) && w.length <= 6) return w.toUpperCase();
      return w[0].toUpperCase() + w.slice(1);
    })
    .join(' ');

/** Blend the three web signals into one comparable demand number. */
export function demandIndex({ vdpViews = 0, leads = 0, calls = 0, srpViews = 0 }) {
  return round(
    vdpViews * DEMAND_WEIGHTS.vdpView +
      leads * DEMAND_WEIGHTS.lead +
      calls * DEMAND_WEIGHTS.call +
      srpViews * DEMAND_WEIGHTS.srpFilterView,
    1
  );
}

// ---------------------------------------------------------------------------
// 1. Rooftop health score
// ---------------------------------------------------------------------------

/**
 * Composite 0-100 inventory health for one store.
 *
 * Components are scored independently and returned alongside the total, because
 * an 62 that is "good gross, terrible aging" needs a different conversation than
 * an 62 that is "great aging, no gross". A single number alone starts arguments;
 * a single number with its parts ends them.
 *
 * Components with no data (no deal history yet) are dropped and the remaining
 * weights renormalized, so a store is never punished for a missing feed.
 */
export function scoreRooftop({ vehicles, deals, windowDays, demandShares, supplyShares }) {
  const used = vehicles.filter((v) => v.condition !== 'new');
  const retail = retailDeals(dealsInWindow(deals, windowDays));
  const usedRetail = retail.filter((d) => d.condition !== 'new');

  const age = ageDistribution(used);
  const gross = grossStats(usedRetail);
  const supply = daysSupply(used.length, usedRetail.length, windowDays);
  const turns = turnRate(usedRetail.length, windowDays, used.length);
  const roi = inventoryRoi(gross.avgTotal, gross.avgCost, turns);
  const alignment = demandAlignment(demandShares, supplyShares);
  const merch = merchandisingScore(used, TARGETS.realPhotoMin);

  // Age health blends "how much is fresh" with "how much is rotting", weighted
  // toward the rot — one 120-day unit costs more than three 40-day units earn.
  const ageScore =
    age.total === 0
      ? null
      : round(
          scale(age.under45Share, 0.4, TARGETS.under45Share) * 0.4 +
            scale(age.over60Share, 0.35, TARGETS.over60Share) * 0.6,
          1
        );

  const components = {
    turn: {
      label: 'Turn',
      score: turns == null ? null : scale(turns, 3, TARGETS.turnRate.ideal),
      value: turns,
      display: turns == null ? 'No sales data' : `${turns.toFixed(1)}x / yr`,
      detail: supply == null ? 'Days supply unavailable' : `${supply} days supply`,
    },
    age: {
      label: 'Age',
      score: ageScore,
      value: age.over60Share,
      display: `${Math.round(age.under45Share * 100)}% under 45 days`,
      detail: `${age.bands.aged + age.bands.distressed} units over 60 days`,
    },
    gross: {
      label: 'Gross',
      score: gross.avgTotal == null ? null
        : scale(gross.avgTotal, TARGETS.totalGrossPerUnit.floor * 0.5, TARGETS.totalGrossPerUnit.ideal),
      value: gross.avgTotal,
      display: gross.avgTotal == null ? 'No deal data' : `$${gross.avgTotal.toLocaleString()} avg total`,
      detail: gross.units ? `${gross.units} retail deals in window` : 'No retail deals in window',
    },
    demandAlignment: {
      label: 'Demand fit',
      score: alignment == null ? null : scale(alignment, 0.25, 0.8),
      value: alignment,
      display: alignment == null ? 'No demand data' : `${Math.round(alignment * 100)}% mix match`,
      detail: 'Inventory mix vs. what shoppers view',
    },
    merchandising: {
      label: 'Merchandising',
      score: merch == null ? null : scale(merch, 0.3, 0.95),
      value: merch,
      display: merch == null ? 'No units' : `${Math.round(merch * 100)}% fully photographed`,
      detail: `${TARGETS.realPhotoMin}+ real photos`,
    },
  };

  // Renormalize over the components that actually have data.
  let weighted = 0;
  let weightUsed = 0;
  for (const [key, c] of Object.entries(components)) {
    if (c.score == null) continue;
    weighted += c.score * HEALTH_WEIGHTS[key];
    weightUsed += HEALTH_WEIGHTS[key];
  }
  const total = weightUsed > 0 ? round(weighted / weightUsed, 1) : null;

  return {
    score: total,
    grade: gradeFor(total),
    components,
    stats: {
      usedUnits: used.length,
      newUnits: vehicles.length - used.length,
      daysSupply: supply,
      daysSupplyScore: scaleBanded(supply, TARGETS.daysSupply),
      turnRate: turns,
      avgDaysToSell: avgDaysToSell(usedRetail),
      inventoryRoi: roi,
      retailUnitsSold: usedRetail.length,
      wholesaleUnits: dealsInWindow(deals, windowDays).filter((d) => d.dealType === 'wholesale').length,
      age,
      gross,
      alignment,
      merchandising: merch,
    },
  };
}

export function gradeFor(score) {
  if (score == null) return { letter: '—', tone: 'neutral', label: 'Insufficient data' };
  if (score >= 85) return { letter: 'A', tone: 'good', label: 'Strong' };
  if (score >= 70) return { letter: 'B', tone: 'good', label: 'Healthy' };
  if (score >= 55) return { letter: 'C', tone: 'warn', label: 'Needs attention' };
  if (score >= 40) return { letter: 'D', tone: 'bad', label: 'At risk' };
  return { letter: 'F', tone: 'bad', label: 'Critical' };
}

// ---------------------------------------------------------------------------
// 2. Buy plan
// ---------------------------------------------------------------------------

/**
 * Rank every segment (make + model) by whether we should be acquiring more.
 *
 * The core comparison is demand share against supply share. A segment pulling
 * 8% of shopper attention while holding 2% of the lot is an opportunity; the
 * reverse is a problem. Gross and turn speed then decide whether the
 * opportunity is worth taking — high demand at negative gross is a trap, and
 * the plan should say so rather than chase volume.
 *
 * Segments with demand and ZERO inventory are included deliberately. They are
 * invisible to any tool that only looks at what you already own, and they are
 * the most actionable rows in the whole platform.
 */
export function buildBuyPlan({ vehicles, deals, demandBySegment, windowDays, targetUnitTotal, canonicalNames = new Map() }) {
  const used = vehicles.filter((v) => v.condition !== 'new');
  const soldUsedRetail = retailDeals(dealsInWindow(deals, windowDays)).filter((d) => d.condition !== 'new');

  const inventoryBySegment = new Map();
  for (const v of used) {
    const key = segmentKey(v.make, v.model);
    if (!inventoryBySegment.has(key)) inventoryBySegment.set(key, []);
    inventoryBySegment.get(key).push(v);
  }

  const dealsBySegment = new Map();
  for (const d of soldUsedRetail) {
    const key = segmentKey(d.make, d.model);
    if (!key || key === '|') continue;
    if (!dealsBySegment.has(key)) dealsBySegment.set(key, []);
    dealsBySegment.get(key).push(d);
  }

  const totalDemand = [...demandBySegment.values()].reduce((a, s) => a + s.demandIndex, 0);
  const totalUnits = used.length;

  const keys = new Set([...demandBySegment.keys(), ...inventoryBySegment.keys()]);
  const rows = [];

  for (const key of keys) {
    const demand = demandBySegment.get(key);
    const units = inventoryBySegment.get(key) || [];
    const segDeals = dealsBySegment.get(key) || [];

    // Name the segment from whichever source spells it best. GA4 lowercases
    // everything, so prefer this rooftop's own inventory, then any rooftop's
    // (a BMW X5 is spelled correctly at the BMW store even when Toyota has none),
    // and only fall back to title-casing the GA4 string.
    const sample = units[0];
    const canonical = canonicalNames.get(key);
    const make = sample?.make || canonical?.make || titleCase(demand?.make) || '—';
    const model = sample?.model || canonical?.model || titleCase(demand?.model) || '—';

    const demandVal = demand?.demandIndex || 0;
    const demandShare = share(demandVal, totalDemand);
    const supplyShare = share(units.length, totalUnits);
    const gap = demandShare - supplyShare;

    const g = grossStats(segDeals);
    const dts = avgDaysToSell(segDeals);
    const over60 = units.filter((u) => u.ageDays != null && u.ageDays > 60).length;

    // Component scores. Each is null when the input is missing, and the weights
    // renormalize below — a brand-new segment with no sales history still ranks
    // on demand alone rather than being scored as if it sold badly.
    const parts = {
      // +/-4 points of share is a large swing in a real lot's mix.
      demandGap: scale(gap, -0.04, 0.04),
      grossPerformance:
        g.avgTotal == null ? null
          : scale(g.avgTotal, TARGETS.totalGrossPerUnit.floor * 0.4, TARGETS.totalGrossPerUnit.ideal * 1.15),
      turnSpeed: dts == null ? null : scale(dts, 95, 18), // fewer days is better
      agingRisk: units.length ? scale(share(over60, units.length), 0.45, 0) : null,
    };

    let weighted = 0, weightUsed = 0;
    for (const [k, v] of Object.entries(parts)) {
      if (v == null) continue;
      weighted += v * BUY_PLAN_WEIGHTS[k];
      weightUsed += BUY_PLAN_WEIGHTS[k];
    }
    const score = weightUsed > 0 ? round(weighted / weightUsed, 1) : null;
    const action = score == null ? null : actionForScore(score);

    // Target depth follows demand share against a days-supply-sized lot.
    const targetUnits = Math.round(demandShare * targetUnitTotal);

    rows.push({
      key, make, model,
      units: units.length,
      targetUnits,
      unitGap: targetUnits - units.length,
      demandIndex: demandVal,
      demandShare: round(demandShare, 4),
      supplyShare: round(supplyShare, 4),
      shareGap: round(gap, 4),
      vdpViews: demand?.vdpViews || 0,
      leads: demand?.leads || 0,
      calls: demand?.calls || 0,
      srpViews: demand?.srpViews || 0,
      unitsSold: segDeals.length,
      avgDaysToSell: dts,
      avgTotalGross: g.avgTotal,
      avgFrontGross: g.avgFront,
      over60Units: over60,
      score,
      action: action?.action ?? null,
      tone: action?.tone ?? 'neutral',
      note: action?.note ?? null,
      parts,
      // The headline case: real demand, nothing on the ground to sell.
      isUnstockedOpportunity: units.length === 0 && demandVal > 0,
    });
  }

  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.demandIndex - a.demandIndex);
  return rows;
}

/**
 * The "what should we be looking for" shortlist.
 *
 * Filters the buy plan to segments where demand meaningfully outruns supply,
 * then sorts by how many units short we are. Deliberately excludes segments
 * whose gross history is bad — chasing demand into a money-losing segment is
 * the most expensive mistake this tool could encourage.
 */
export function acquisitionTargets(buyPlan, { minDemandIndex = 50, limit = 25 } = {}) {
  return buyPlan
    .filter((r) => r.demandIndex >= minDemandIndex)
    .filter((r) => r.unitGap > 0)
    .filter((r) => r.avgTotalGross == null || r.avgTotalGross > TARGETS.totalGrossPerUnit.floor * 0.4)
    .sort((a, b) => b.unitGap - a.unitGap || b.demandIndex - a.demandIndex)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// 3. VIN-level diagnosis
// ---------------------------------------------------------------------------

/**
 * Attach an attention index and a diagnosis to every used unit.
 *
 * The median used for comparison is per rooftop and per age band, not global.
 * Comparing a fresh unit against the whole-lot median would flag every new
 * arrival as hot and every aged unit as invisible, which is just measuring age
 * a second time.
 */
export function diagnoseVins({ vehicles, demandByVin, windowDays }) {
  const used = vehicles.filter((v) => v.condition !== 'new');

  const enriched = used.map((v) => ({
    ...v,
    vdpViews: demandByVin.get(v.vin) || 0,
    viewsPerDay: viewsPerDay(demandByVin.get(v.vin) || 0, v.ageDays, windowDays),
  }));

  // Peer group: same rooftop, same age band.
  const peerMedians = new Map();
  for (const v of enriched) {
    const band = v.ageDays == null ? 'unknown' : bandForAge(v.ageDays).key;
    const group = `${v.rooftopId}|${band}`;
    if (!peerMedians.has(group)) peerMedians.set(group, []);
    peerMedians.get(group).push(v.viewsPerDay);
  }
  for (const [group, values] of peerMedians) peerMedians.set(group, median(values));

  return enriched.map((v) => {
    const band = v.ageDays == null ? 'unknown' : bandForAge(v.ageDays).key;
    const peer = peerMedians.get(`${v.rooftopId}|${band}`);
    const idx = attentionIndex(v.vdpViews, v.ageDays, windowDays, peer);
    const withIndex = { ...v, attentionIndex: idx ?? 0, peerMedianViewsPerDay: peer };
    const d = diagnose(withIndex);
    return {
      ...withIndex,
      ageBand: band,
      diagnosis: d.key,
      diagnosisLabel: d.label,
      severity: d.severity,
      recommendedAction: d.action,
    };
  });
}

/** Roll the per-VIN diagnoses into a count per category, worst first. */
export function diagnosisSummary(diagnosed) {
  const order = ['critical', 'high', 'medium', 'none'];
  const counts = new Map();
  for (const v of diagnosed) {
    if (!counts.has(v.diagnosis)) {
      counts.set(v.diagnosis, { key: v.diagnosis, label: v.diagnosisLabel, severity: v.severity, count: 0, units: [] });
    }
    const rec = counts.get(v.diagnosis);
    rec.count++;
    rec.units.push(v.vin);
  }
  return [...counts.values()].sort(
    (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || b.count - a.count
  );
}
