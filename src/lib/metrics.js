// Metrics engine. Pure functions only — no I/O, no config reads at call time.
//
// Every number the dashboard shows is computed here so it can be unit tested and
// argued with. Where a metric has more than one accepted industry definition the
// chosen one is stated in the comment, because "turn rate" means three different
// things depending on who you ask.

import { AGE_BANDS, bandForAge, bandForPrice } from '../config/thresholds.js';

export const DAY_MS = 86400000;

export const round = (n, places = 0) => {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

const mean = (nums) => (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null);

export function median(nums) {
  const arr = nums.filter(Number.isFinite).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

/** Days a unit has been on the lot as of `asOf`. */
export function ageDays(inventoryDate, asOf = new Date()) {
  if (!inventoryDate) return null;
  const d = Math.floor((new Date(asOf) - new Date(inventoryDate)) / DAY_MS);
  return Number.isFinite(d) && d >= 0 ? d : null;
}

/** Counts and shares per age band. Units with no date land in `unknown`. */
export function ageDistribution(vehicles) {
  const bands = Object.fromEntries(AGE_BANDS.map((b) => [b.key, 0]));
  let unknown = 0;
  for (const v of vehicles) {
    if (v.ageDays == null) { unknown++; continue; }
    bands[bandForAge(v.ageDays).key]++;
  }
  const dated = vehicles.length - unknown;
  const share = (n) => (dated ? n / dated : 0);
  return {
    bands,
    unknown,
    total: vehicles.length,
    under45Share: share(bands.fresh + bands.working + bands.watch),
    over60Share: share(bands.aged + bands.distressed),
    over90Count: bands.distressed,
    avgAge: round(mean(vehicles.map((v) => v.ageDays).filter(Number.isFinite)), 1),
    medianAge: round(median(vehicles.map((v) => v.ageDays)), 1),
  };
}

/** Retail deals only. Wholesaling an aged unit is not proof it retails. */
export const retailDeals = (deals) => deals.filter((d) => d.dealType === 'retail');

export function dealsInWindow(deals, windowDays, asOf = new Date()) {
  const cutoff = new Date(asOf).getTime() - windowDays * DAY_MS;
  return deals.filter((d) => new Date(d.saleDate).getTime() >= cutoff);
}

/**
 * Days supply = units on hand / average retail units sold per day.
 *
 * The single most-quoted used-car number: how many days the current lot lasts at
 * the current sales rate. Returns null rather than Infinity when nothing has
 * sold, so the UI can say "no sales history" instead of printing a bogus number.
 */
export function daysSupply(unitsOnHand, retailUnitsSold, windowDays) {
  if (!retailUnitsSold || !windowDays) return null;
  const perDay = retailUnitsSold / windowDays;
  return perDay > 0 ? round(unitsOnHand / perDay, 1) : null;
}

/**
 * Annualized inventory turns.
 *
 * Defined here as units sold per year divided by average units on hand, which is
 * the accounting definition. It is NOT 365/avgDaysToSell — that variant ignores
 * the units sitting still and flatters a lot full of aged cars.
 */
export function turnRate(retailUnitsSold, windowDays, avgUnitsOnHand) {
  if (!avgUnitsOnHand || !windowDays || !retailUnitsSold) return null;
  const annualized = retailUnitsSold * (365 / windowDays);
  return round(annualized / avgUnitsOnHand, 2);
}

/** Gross summary across a set of deals. */
export function grossStats(deals) {
  if (!deals.length) {
    return { units: 0, avgFront: null, avgBack: null, avgTotal: null, totalGross: 0, avgCost: null, negativeFrontShare: null };
  }
  const front = deals.map((d) => d.frontGross ?? 0);
  const back = deals.map((d) => d.backGross ?? 0);
  const total = deals.map((d) => d.totalGross ?? 0);
  const costs = deals.map((d) => d.cost).filter(Number.isFinite);
  return {
    units: deals.length,
    avgFront: round(mean(front)),
    avgBack: round(mean(back)),
    avgTotal: round(mean(total)),
    medianTotal: round(median(total)),
    totalGross: round(total.reduce((a, b) => a + b, 0)),
    avgCost: costs.length ? round(mean(costs)) : null,
    // A quarter of deals underwater on the front is a buying problem, not a
    // closing problem. Worth surfacing on its own.
    negativeFrontShare: round(front.filter((f) => f < 0).length / deals.length, 3),
  };
}

export const avgDaysToSell = (deals) =>
  round(mean(deals.map((d) => d.daysToSell).filter(Number.isFinite)), 1);

/**
 * Annualized return on inventory investment = (gross per unit / cost per unit) x turns.
 *
 * This is the number that settles the eternal "hold for gross vs turn faster"
 * argument. A $1,500 gross at 12 turns beats a $3,000 gross at 5 turns, and this
 * is the metric that shows it.
 */
export function inventoryRoi(avgTotalGross, avgCost, turns) {
  if (!avgTotalGross || !avgCost || !turns || avgCost <= 0) return null;
  return round((avgTotalGross / avgCost) * turns, 3);
}

/**
 * Attention index — how much web interest a unit gets versus its peers.
 *
 * Views are normalized by EXPOSURE days, not age: GA4 gives us a fixed lookback
 * window, so a 200-day-old car has only been observed for `windowDays` of it.
 * Dividing lifetime-to-date views by full age would make every aged unit look
 * invisible purely as an artifact of the window.
 *
 * 1.0 = exactly the segment median. Below 0.5 nobody is looking; above 1.5 it is hot.
 */
export function attentionIndex(views, ageDaysValue, windowDays, segmentMedianPerDay) {
  if (!segmentMedianPerDay || segmentMedianPerDay <= 0) return null;
  const exposure = Math.max(1, Math.min(ageDaysValue ?? windowDays, windowDays));
  const perDay = (views || 0) / exposure;
  return round(perDay / segmentMedianPerDay, 2);
}

export function viewsPerDay(views, ageDaysValue, windowDays) {
  const exposure = Math.max(1, Math.min(ageDaysValue ?? windowDays, windowDays));
  return round((views || 0) / exposure, 3);
}

/** Share of a total, guarding division by zero. */
export const share = (part, total) => (total > 0 ? part / total : 0);

/**
 * Demand alignment — how closely the inventory mix matches the demand mix.
 *
 * Total variation distance between the two share distributions, inverted so 1.0
 * means the lot mirrors what shoppers are looking at and 0 means it is stocked
 * against demand entirely. Keys present in only one distribution count fully as
 * mismatch, which is intended: a model with demand and zero units is exactly the
 * gap this platform is built to find.
 */
export function demandAlignment(demandShares, supplyShares) {
  const keys = new Set([...demandShares.keys(), ...supplyShares.keys()]);
  if (!keys.size) return null;
  let distance = 0;
  for (const k of keys) distance += Math.abs((demandShares.get(k) || 0) - (supplyShares.get(k) || 0));
  return round(1 - distance / 2, 3);
}

/** Normalize a Map of counts into a Map of shares. */
export function toShares(counts) {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const out = new Map();
  for (const [k, v] of counts) out.set(k, share(v, total));
  return out;
}

/** Merchandising completeness, 0-1: photos are the whole game online. */
export function merchandisingScore(vehicles, realPhotoMin) {
  if (!vehicles.length) return null;
  const ok = vehicles.filter((v) => (v.realPhotoCount || 0) >= realPhotoMin).length;
  return round(ok / vehicles.length, 3);
}

/** Linear 0-100 scale with clamping. Used to turn raw metrics into score inputs. */
export function scale(value, worst, best) {
  if (value == null || !Number.isFinite(value)) return null;
  if (best === worst) return 50;
  const t = (value - worst) / (best - worst);
  return round(Math.max(0, Math.min(1, t)) * 100, 1);
}

/**
 * Score a value that has an ideal midpoint and is penalized in both directions.
 * Days supply behaves this way: 20 days is starvation, 90 is a floorplan problem.
 */
export function scaleBanded(value, { ideal, min, max }) {
  if (value == null || !Number.isFinite(value)) return null;
  if (value >= min && value <= max) {
    const halfWidth = Math.max(ideal - min, max - ideal) || 1;
    return round(100 - (Math.abs(value - ideal) / halfWidth) * 25, 1);
  }
  const distance = value < min ? min - value : value - max;
  const tolerance = Math.max(ideal * 0.75, 1);
  return round(Math.max(0, 75 - (distance / tolerance) * 75), 1);
}

export { bandForAge, bandForPrice };
