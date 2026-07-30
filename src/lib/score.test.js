import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  demandIndex, segmentKey, scoreRooftop, gradeFor, buildBuyPlan,
  acquisitionTargets, diagnoseVins, diagnosisSummary,
} from './score.js';

const vehicle = (o = {}) => ({
  vin: o.vin || 'V'.repeat(17), rooftopId: 'toyota', condition: 'used',
  make: 'Toyota', model: 'RAV4', ageDays: 10, realPhotoCount: 20, price: 25000, ...o,
});
const deal = (o = {}) => ({
  vin: 'D'.repeat(17), rooftopId: 'toyota', dealType: 'retail', condition: 'used',
  saleDate: new Date().toISOString().slice(0, 10), daysToSell: 35,
  frontGross: 1800, backGross: 1400, totalGross: 3200, cost: 20000,
  make: 'Toyota', model: 'RAV4', ...o,
});

test('segmentKey collapses spacing and case', () => {
  assert.equal(segmentKey('Toyota', 'Grand Highlander Hybrid'), segmentKey('toyota', 'grandhighlanderhybrid'));
  assert.equal(segmentKey('Mercedes-Benz', 'S 550'), 'mercedesbenz|s550');
});

test('demandIndex weights leads and calls above raw views', () => {
  assert.equal(demandIndex({ vdpViews: 100 }), 100);
  assert.equal(demandIndex({ leads: 4 }), 100, 'a lead carries 25 views of signal');
  assert.equal(demandIndex({ vdpViews: 10, leads: 1, calls: 1, srpViews: 10 }), 10 + 25 + 15 + 6);
});

test('gradeFor maps scores to letters and reports missing data', () => {
  assert.equal(gradeFor(90).letter, 'A');
  assert.equal(gradeFor(60).letter, 'C');
  assert.equal(gradeFor(10).letter, 'F');
  assert.equal(gradeFor(null).letter, '—');
  assert.equal(gradeFor(null).label, 'Insufficient data');
});

test('scoreRooftop renormalizes when a data source is missing', () => {
  const vehicles = [vehicle({ vin: 'A'.repeat(17) }), vehicle({ vin: 'B'.repeat(17), ageDays: 80 })];
  const shares = new Map([['toyota|rav4', 1]]);

  // No deals at all: turn and gross have no data and must not drag the score to zero.
  const noDeals = scoreRooftop({ vehicles, deals: [], windowDays: 90, demandShares: shares, supplyShares: shares });
  assert.equal(noDeals.components.turn.score, null);
  assert.equal(noDeals.components.gross.score, null);
  assert.equal(noDeals.components.turn.display, 'No sales data');
  assert.ok(noDeals.score > 0, 'score still computes from the components that do have data');

  // Perfect demand alignment and full photos should score well on those parts.
  assert.equal(noDeals.components.demandAlignment.score, 100);
  assert.equal(noDeals.components.merchandising.score, 100);
});

test('scoreRooftop counts only used retail deals in velocity', () => {
  const vehicles = Array.from({ length: 20 }, (_, i) => vehicle({ vin: String(i).padStart(17, '0') }));
  const deals = [
    ...Array.from({ length: 10 }, () => deal()),
    deal({ dealType: 'wholesale' }),
    deal({ condition: 'new' }),
  ];
  const shares = new Map([['toyota|rav4', 1]]);
  const r = scoreRooftop({ vehicles, deals, windowDays: 90, demandShares: shares, supplyShares: shares });

  assert.equal(r.stats.retailUnitsSold, 10, 'wholesale and new are excluded');
  assert.equal(r.stats.wholesaleUnits, 1);
  assert.equal(r.stats.daysSupply, 180, '20 units at 10 sales per 90 days');
  assert.ok(r.stats.inventoryRoi > 0);
});

test('buildBuyPlan surfaces demand for models we do not stock', () => {
  const vehicles = [vehicle({ vin: 'A'.repeat(17), make: 'Toyota', model: 'Camry' })];
  const demandBySegment = new Map([
    ['toyota|camry', { make: 'toyota', model: 'camry', demandIndex: 100, vdpViews: 100 }],
    // Real demand, zero units on the ground. This row is the whole point.
    ['ford|f150',    { make: 'ford',   model: 'f150',  demandIndex: 400, srpViews: 400 }],
  ]);

  const plan = buildBuyPlan({ vehicles, deals: [], demandBySegment, windowDays: 90, targetUnitTotal: 50 });
  const f150 = plan.find((r) => r.key === 'ford|f150');

  assert.ok(f150, 'segment with no inventory still appears');
  assert.equal(f150.units, 0);
  assert.equal(f150.isUnstockedOpportunity, true);
  assert.equal(f150.make, 'Ford', 'name is title-cased from the GA4 lowercase value');
  assert.ok(f150.unitGap > 0, 'we are short units against demand');
  assert.equal(f150.action, 'BUY MORE');
});

test('buildBuyPlan tells an overstocked, slow segment to stop', () => {
  // Shares are relative, so the lot needs a second segment for "overstocked" to
  // mean anything: 30 Mirai against 10 RAV4 is 75% of the lot for 1% of demand.
  const vehicles = [
    ...Array.from({ length: 30 }, (_, i) =>
      vehicle({ vin: String(i).padStart(17, 'X'), make: 'Toyota', model: 'Mirai', ageDays: 120 })),
    ...Array.from({ length: 10 }, (_, i) =>
      vehicle({ vin: String(i).padStart(17, 'R'), make: 'Toyota', model: 'RAV4', ageDays: 20 })),
  ];
  const demandBySegment = new Map([
    ['toyota|mirai', { make: 'toyota', model: 'mirai', demandIndex: 5, vdpViews: 5 }],
    ['toyota|rav4',  { make: 'toyota', model: 'rav4',  demandIndex: 900, vdpViews: 900 }],
  ]);
  const deals = Array.from({ length: 2 }, () =>
    deal({ model: 'Mirai', daysToSell: 130, frontGross: -900, backGross: 400, totalGross: -500 })
  );

  const plan = buildBuyPlan({ vehicles, deals, demandBySegment, windowDays: 90, targetUnitTotal: 30 });
  const mirai = plan.find((r) => r.key === 'toyota|mirai');

  assert.equal(mirai.action, 'STOP');
  assert.ok(mirai.shareGap < 0, 'supply exceeds demand');
  assert.equal(mirai.over60Units, 30);
});

test('acquisitionTargets excludes segments that lose money', () => {
  const plan = [
    { key: 'a', demandIndex: 500, unitGap: 5, avgTotalGross: 3800 },
    { key: 'b', demandIndex: 500, unitGap: 8, avgTotalGross: -400 },  // demand, but bleeds
    { key: 'c', demandIndex: 500, unitGap: 3, avgTotalGross: null },  // untested, allowed
    { key: 'd', demandIndex: 500, unitGap: 0, avgTotalGross: 4000 },  // already stocked to target
    { key: 'e', demandIndex: 5,   unitGap: 9, avgTotalGross: 4000 },  // demand too thin
  ];
  const keys = acquisitionTargets(plan).map((r) => r.key);
  assert.deepEqual(keys, ['a', 'c'], 'money-losing, satisfied, and low-demand segments are all dropped');
});

test('diagnoseVins separates a pricing problem from an exposure problem', () => {
  // Two aged units at the same store and age band. One is getting heavy traffic,
  // the other almost none. They need opposite fixes, and lumping them together
  // as "aged inventory" is what makes dealers discount cars nobody has seen.
  const vehicles = [
    vehicle({ vin: 'P'.repeat(17), ageDays: 70 }),   // lots of views -> priced wrong
    vehicle({ vin: 'I'.repeat(17), ageDays: 70 }),   // no views      -> invisible
    vehicle({ vin: 'M'.repeat(17), ageDays: 70 }),   // median
  ];
  const demandByVin = new Map([
    ['P'.repeat(17), 300],
    ['I'.repeat(17), 2],
    ['M'.repeat(17), 60],
  ]);

  const out = diagnoseVins({ vehicles, demandByVin, windowDays: 30 });
  const byVin = Object.fromEntries(out.map((v) => [v.vin, v]));

  assert.equal(byVin['P'.repeat(17)].diagnosis, 'priced-wrong');
  assert.equal(byVin['I'.repeat(17)].diagnosis, 'invisible');
  assert.ok(byVin['P'.repeat(17)].attentionIndex > byVin['I'.repeat(17)].attentionIndex);
});

test('diagnoseVins puts a photo problem ahead of everything else', () => {
  // No real photos is the root cause; repricing a car with no pictures is
  // donating gross. This rule must win even when the unit is also aged.
  const vehicles = [vehicle({ vin: 'N'.repeat(17), ageDays: 90, realPhotoCount: 0 })];
  const out = diagnoseVins({ vehicles, demandByVin: new Map(), windowDays: 30 });
  assert.equal(out[0].diagnosis, 'fix-photos');
});

test('diagnoseVins compares within an age band, not across the whole lot', () => {
  // A fresh unit with modest traffic should not be graded against aged units.
  const vehicles = [
    vehicle({ vin: 'F'.repeat(17), ageDays: 5 }),
    vehicle({ vin: 'G'.repeat(17), ageDays: 5 }),
    vehicle({ vin: 'H'.repeat(17), ageDays: 80 }),
  ];
  const demandByVin = new Map([['F'.repeat(17), 50], ['G'.repeat(17), 50], ['H'.repeat(17), 400]]);
  const out = diagnoseVins({ vehicles, demandByVin, windowDays: 30 });
  const fresh = out.find((v) => v.vin === 'F'.repeat(17));
  assert.equal(fresh.attentionIndex, 1, 'peer median is its own age band, so it reads as typical');
  assert.equal(fresh.diagnosis, 'on-track');
});

test('diagnosisSummary orders by severity', () => {
  const summary = diagnosisSummary([
    { diagnosis: 'on-track', diagnosisLabel: 'On track', severity: 'none', vin: '1' },
    { diagnosis: 'priced-wrong', diagnosisLabel: 'Priced wrong', severity: 'critical', vin: '2' },
    { diagnosis: 'fix-photos', diagnosisLabel: 'Fix photos first', severity: 'high', vin: '3' },
  ]);
  assert.deepEqual(summary.map((s) => s.severity), ['critical', 'high', 'none']);
});
