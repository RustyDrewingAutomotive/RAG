import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ageDays, ageDistribution, daysSupply, turnRate, grossStats, avgDaysToSell,
  inventoryRoi, attentionIndex, demandAlignment, toShares, median,
  merchandisingScore, scale, scaleBanded, retailDeals, dealsInWindow,
} from './metrics.js';

const asOf = new Date('2026-07-30T12:00:00Z');

test('ageDays counts whole days and rejects future dates', () => {
  assert.equal(ageDays('2026-07-01', asOf), 29);
  assert.equal(ageDays('2026-07-30', asOf), 0);
  assert.equal(ageDays(null, asOf), null);
  assert.equal(ageDays('2026-12-01', asOf), null);
});

test('ageDistribution buckets and computes shares off dated units only', () => {
  const d = ageDistribution([
    { ageDays: 5 }, { ageDays: 20 }, { ageDays: 40 },
    { ageDays: 70 }, { ageDays: 120 }, { ageDays: null },
  ]);
  assert.equal(d.total, 6);
  assert.equal(d.unknown, 1);
  assert.equal(d.bands.fresh, 1);
  assert.equal(d.bands.aged, 1);
  assert.equal(d.bands.distressed, 1);
  // 3 of the 5 DATED units are under 45 — the undated one must not dilute it.
  assert.equal(d.under45Share, 0.6);
  assert.equal(d.over60Share, 0.4);
});

test('daysSupply divides on-hand by daily sales rate', () => {
  // 90 sold in 90 days = 1/day; 45 units on hand = 45 days supply.
  assert.equal(daysSupply(45, 90, 90), 45);
  assert.equal(daysSupply(45, 0, 90), null, 'no sales history returns null, not Infinity');
  assert.equal(daysSupply(45, 90, 0), null);
});

test('turnRate annualizes units sold against average on-hand', () => {
  // 100 units in 90 days -> 405.6/yr against 40 on hand -> ~10.1 turns.
  assert.equal(turnRate(100, 90, 40), 10.14);
  assert.equal(turnRate(0, 90, 40), null);
  assert.equal(turnRate(100, 90, 0), null);
});

test('grossStats averages front, back, total and flags negative fronts', () => {
  const g = grossStats([
    { frontGross: 1000, backGross: 1000, totalGross: 2000, cost: 20000 },
    { frontGross: -500, backGross: 1500, totalGross: 1000, cost: 22000 },
    { frontGross: 3000, backGross: 500, totalGross: 3500, cost: 18000 },
  ]);
  assert.equal(g.units, 3);
  assert.equal(g.avgFront, 1167);
  assert.equal(g.avgTotal, 2167);
  assert.equal(g.totalGross, 6500);
  assert.equal(g.avgCost, 20000);
  assert.equal(g.negativeFrontShare, 0.333);
});

test('grossStats on an empty set returns nulls, not NaN', () => {
  const g = grossStats([]);
  assert.equal(g.units, 0);
  assert.equal(g.avgTotal, null);
  assert.equal(g.totalGross, 0);
});

test('inventoryRoi multiplies margin on cost by turns', () => {
  // $4,000 gross on $20,000 cost = 20% margin, at 10 turns = 200% annual ROI.
  assert.equal(inventoryRoi(4000, 20000, 10), 2);
  assert.equal(inventoryRoi(4000, 0, 10), null);
  assert.equal(inventoryRoi(null, 20000, 10), null);
});

test('attentionIndex normalizes by exposure window, not full age', () => {
  // A 200-day-old car observed through a 30-day GA4 window: 60 views over 30
  // exposure days = 2/day. Against a 2/day segment median that is exactly 1.0.
  // Dividing by 200 instead would report 0.15 and wrongly call it invisible.
  assert.equal(attentionIndex(60, 200, 30, 2), 1);
  // A 10-day-old car: 40 views over 10 days = 4/day = 2x the median.
  assert.equal(attentionIndex(40, 10, 30, 2), 2);
  assert.equal(attentionIndex(0, 50, 30, 2), 0);
  assert.equal(attentionIndex(60, 200, 30, 0), null);
});

test('demandAlignment is 1 for a perfect match and 0 for disjoint mixes', () => {
  const a = new Map([['toyota|rav4', 0.5], ['toyota|camry', 0.5]]);
  assert.equal(demandAlignment(a, new Map(a)), 1);

  const disjoint = new Map([['ford|f150', 0.5], ['honda|crv', 0.5]]);
  assert.equal(demandAlignment(a, disjoint), 0);

  // Only RAV4 overlaps, at 0.5 of each mix. Alignment equals the shared mass.
  const partial = new Map([['toyota|rav4', 0.5], ['ford|f150', 0.5]]);
  assert.equal(demandAlignment(a, partial), 0.5);

  // Three quarters shared -> alignment 0.75.
  const mostly = new Map([['toyota|rav4', 0.5], ['toyota|camry', 0.25], ['ford|f150', 0.25]]);
  assert.equal(demandAlignment(a, mostly), 0.75);
});

test('toShares normalizes counts to a distribution summing to 1', () => {
  const s = toShares(new Map([['a', 3], ['b', 1]]));
  assert.equal(s.get('a'), 0.75);
  assert.equal(s.get('b'), 0.25);
});

test('median handles even and odd lengths and ignores non-numbers', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([1, null, 3]), 2);
  assert.equal(median([]), null);
});

test('merchandisingScore counts units meeting the real-photo floor', () => {
  const v = [{ realPhotoCount: 12 }, { realPhotoCount: 3 }, { realPhotoCount: 0 }, { realPhotoCount: 8 }];
  assert.equal(merchandisingScore(v, 8), 0.5);
  assert.equal(merchandisingScore([], 8), null);
});

test('scale clamps to the 0-100 range', () => {
  assert.equal(scale(5, 0, 10), 50);
  assert.equal(scale(-5, 0, 10), 0);
  assert.equal(scale(50, 0, 10), 100);
  assert.equal(scale(null, 0, 10), null);
});

test('scaleBanded penalizes both starvation and overstock', () => {
  const band = { ideal: 45, min: 30, max: 60 };
  assert.equal(scaleBanded(45, band), 100, 'at ideal');
  assert.ok(scaleBanded(30, band) >= 75, 'inside the band stays strong');
  assert.ok(scaleBanded(60, band) >= 75);
  // Outside the band drops below the in-band floor in BOTH directions.
  assert.ok(scaleBanded(15, band) < 75, 'starved lot is penalized');
  assert.ok(scaleBanded(120, band) < 75, 'overstocked lot is penalized');
  assert.equal(scaleBanded(null, band), null);
});

test('retailDeals excludes wholesale and fleet', () => {
  const deals = [
    { dealType: 'retail' }, { dealType: 'wholesale' }, { dealType: 'fleet' }, { dealType: 'retail' },
  ];
  assert.equal(retailDeals(deals).length, 2);
});

test('dealsInWindow keeps only sales inside the lookback', () => {
  const deals = [{ saleDate: '2026-07-20' }, { saleDate: '2026-06-01' }, { saleDate: '2026-07-29' }];
  assert.equal(dealsInWindow(deals, 30, asOf).length, 2);
});

test('avgDaysToSell ignores deals with no computable age', () => {
  assert.equal(avgDaysToSell([{ daysToSell: 30 }, { daysToSell: 60 }, { daysToSell: null }]), 45);
});
