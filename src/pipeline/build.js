// ETL + compute. Produces the single JSON payload the dashboard reads.
//
//   node --env-file-if-exists=.env src/pipeline/build.js
//   node ... src/pipeline/build.js --offline     (reuse the cached inventory pull)
//   node ... src/pipeline/build.js --days 60     (widen the GA4 demand window)
//   node ... src/pipeline/build.js --demo        (fictional group, no credentials — see connectors/demo.js)
//
// Order matters: inventory first (it defines the VIN universe), then demand
// (keyed to those VINs), then vAuto cost, then deal history. Each stage degrades
// to a documented "unavailable" rather than failing the run, so a missing vendor
// feed costs you those metrics and nothing else.

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { ROOFTOPS, GROUP, CONFIG_WARNINGS } from '../config/rooftops.js';
import { TARGETS, DEMAND_WEIGHTS, PRICE_BANDS, AGE_BANDS } from '../config/thresholds.js';
import { fetchInventory } from '../connectors/inventory-dealercom.js';
import { fetchDemand, modelKey } from '../connectors/ga4.js';
import { fetchVauto } from '../connectors/vauto.js';
import { fetchDealerVault } from '../connectors/dealervault.js';
import { synthesizeInventory, synthesizeDemand } from '../connectors/demo.js';
import { ageDays, round, toShares, share, retailDeals, dealsInWindow, daysSupply, bandForPrice } from '../lib/metrics.js';
import { scoreRooftop, buildBuyPlan, acquisitionTargets, diagnoseVins, diagnosisSummary, demandIndex, segmentKey } from '../lib/score.js';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const DEMAND_DAYS = Number(flag('days', 30));
const DEAL_WINDOW_DAYS = Number(flag('deal-days', 90));
const CACHE = '.cache/inventory.json';

// Demo mode: every feed is synthetic and says so. The config loader already
// switched to dealer.config.demo.json when it saw this flag.
const DEMO = has('demo');

const log = (msg) => console.log(msg);

// ---------------------------------------------------------------------------

async function loadInventory() {
  if (DEMO) {
    const result = synthesizeInventory({ rooftops: ROOFTOPS });
    log(`  inventory: ${result.vehicles.length} units synthesized (demo)`);
    return result;
  }
  if (has('offline')) {
    try {
      const cached = JSON.parse(await readFile(CACHE, 'utf8'));
      log(`  inventory: ${cached.vehicles.length} units from cache (${cached.fetchedAt})`);
      return cached;
    } catch {
      log('  inventory: no cache found, falling back to a live pull');
    }
  }
  const result = await fetchInventory({
    onProgress: (n, total) => process.stdout.write(`\r  inventory: ${n}/${total}`),
  });
  process.stdout.write('\r');
  log(`  inventory: ${result.vehicles.length} units live (${result.sourceTotal} reported)`);
  await mkdir('.cache', { recursive: true });
  await writeFile(CACHE, JSON.stringify(result));
  return result;
}

/**
 * Merge model-level and SRP demand into one map per rooftop.
 *
 * Model demand comes from ASC item events (a real VDP view of a real car).
 * SRP demand comes from filter query strings and is the only signal for models
 * we do not stock, so the two are summed into a single blended index rather
 * than kept apart — the buy plan needs one comparable number per segment.
 */
function buildDemandBySegment(rooftopDemand, { usedOnly = true } = {}) {
  const out = new Map();
  const ensure = (key, make, model) => {
    if (!out.has(key)) out.set(key, { key, make, model, vdpViews: 0, leads: 0, calls: 0, srpViews: 0, demandIndex: 0 });
    return out.get(key);
  };

  for (const m of rooftopDemand.models || []) {
    // ASC `item_condition` is new | used | cpo. A used-car platform should not
    // let new-car browsing distort what we buy at auction.
    if (usedOnly && m.conditions.length && !m.conditions.some((c) => c === 'used' || c === 'cpo')) continue;
    const rec = ensure(m.key, m.make, m.model);
    rec.vdpViews += m.vdpViews;
    rec.leads += m.leads;
    rec.calls += m.calls;
  }

  for (const s of rooftopDemand.srp || []) {
    if (usedOnly && !s.isUsed) continue;
    // A make-only filter ("show me Fords") is real demand but names no model, so
    // it cannot become a buy target on its own. Counted separately below.
    if (!s.model) continue;
    const rec = ensure(s.key, s.make, s.model);
    rec.srpViews += s.views;
  }

  for (const rec of out.values()) rec.demandIndex = demandIndex(rec);
  return out;
}

/** Make-level demand, including makes we stock zero of. */
function buildMakeDemand(rooftopDemand) {
  const out = new Map();
  for (const s of rooftopDemand.srp || []) {
    if (!s.isUsed || !s.make) continue;
    const key = String(s.make).toLowerCase();
    out.set(key, (out.get(key) || 0) + s.views);
  }
  return out;
}

// ---------------------------------------------------------------------------

async function main() {
  const startedAt = Date.now();
  log(`\n${GROUP.name} — Used Car Intelligence build\n`);
  for (const w of CONFIG_WARNINGS) log(`  ~ config: ${w}`);

  // 1. Inventory ------------------------------------------------------------
  const inventory = await loadInventory();
  const asOf = new Date();
  const vehicles = inventory.vehicles.map((v) => ({ ...v, ageDays: ageDays(v.inventoryDate, asOf) }));

  // 2. Website demand -------------------------------------------------------
  let demand = { byVin: new Map(), byRooftop: {}, supplemental: [], errors: [], configGaps: [], windowDays: DEMAND_DAYS };
  let demandAvailable = true;
  try {
    demand = DEMO
      ? synthesizeDemand({ vehicles, rooftops: ROOFTOPS, days: DEMAND_DAYS })
      : await fetchDemand({
          days: DEMAND_DAYS,
          onProgress: (name) => process.stdout.write(`\r  demand: ${name.padEnd(46)}`),
        });
    process.stdout.write('\r' + ' '.repeat(60) + '\r');
    log(`  demand: ${demand.byVin.size} VINs with traffic over ${DEMAND_DAYS} days`);
    for (const e of demand.errors) log(`    ! ${e.rooftop}: ${e.error}`);
    for (const g of demand.configGaps) log(`    ~ ${g.name}: ASC "${g.dimension.replace('customEvent:', '')}" not registered in GA4`);
    for (const u of demand.unconfigured || []) log(`    ~ ${u.name}: no GA4 property configured (see .env.example)`);
  } catch (e) {
    demandAvailable = false;
    log(`  demand: UNAVAILABLE — ${e.message}`);
  }

  // 3. Cost and market position (vAuto) -------------------------------------
  let vauto = { byVin: new Map(), mode: 'unavailable' };
  try {
    // A demo must never read someone's real CSV exports, whatever .env says.
    vauto = await fetchVauto(DEMO ? { vehicles, mode: 'synthetic' } : { vehicles });
    for (const v of vehicles) {
      const rec = vauto.byVin.get(v.vin);
      if (!rec) continue;
      v.cost = rec.cost;
      v.reconCost = rec.reconCost;
      v.totalCost = (rec.cost ?? 0) + (rec.reconCost ?? 0) || null;
      v.buyChannel = rec.buyChannel;
      v.priceToMarket = rec.priceToMarket;
      v.costToMarket = rec.costToMarket;
      v.marketDaysSupply = rec.marketDaysSupply;
      v.costModeled = rec.modeled;
      // vAuto's own inventory date beats the website's when both exist.
      if (rec.inventoryDate) {
        v.inventoryDate = rec.inventoryDate;
        v.ageDays = ageDays(rec.inventoryDate, asOf);
      }
    }
    log(`  vAuto: ${vauto.byVin.size} units costed (mode: ${vauto.mode})`);
  } catch (e) {
    log(`  vAuto: UNAVAILABLE — ${e.message}`);
  }

  // 4. Deal history (DealerVault) -------------------------------------------
  const groupDemandBySegment = new Map();
  for (const r of ROOFTOPS) {
    const d = demand.byRooftop[r.id];
    if (!d) continue;
    for (const [key, rec] of buildDemandBySegment(d)) {
      if (!groupDemandBySegment.has(key)) groupDemandBySegment.set(key, { ...rec });
      else {
        const g = groupDemandBySegment.get(key);
        g.vdpViews += rec.vdpViews; g.leads += rec.leads; g.calls += rec.calls; g.srpViews += rec.srpViews;
        g.demandIndex = demandIndex(g);
      }
    }
  }
  const demandForSynthesis = new Map([...groupDemandBySegment].map(([k, v]) => [k, v.demandIndex]));

  let dv = { deals: [], mode: 'unavailable' };
  try {
    dv = await fetchDealerVault({
      vehicles, demandByModelKey: demandForSynthesis, windowDays: 180,
      ...(DEMO ? { mode: 'synthetic' } : {}),
    });
    log(`  DealerVault: ${dv.deals.length} deals (mode: ${dv.mode})`);
  } catch (e) {
    log(`  DealerVault: UNAVAILABLE — ${e.message}`);
  }

  const dealsModeled = dv.deals.some((d) => d.modeled);
  const costModeled = [...vauto.byVin.values()].some((r) => r.modeled);

  // Canonical make/model spelling, harvested from the whole group's inventory.
  // GA4 hands back lowercase ASC values, and a model absent from one rooftop is
  // usually spelled correctly at another.
  const canonicalNames = new Map();
  for (const v of vehicles) {
    if (!v.make || !v.model) continue;
    const k = segmentKey(v.make, v.model);
    if (!canonicalNames.has(k)) canonicalNames.set(k, { make: v.make, model: v.model });
  }

  // 5. Score each rooftop ---------------------------------------------------
  const rooftopResults = [];
  for (const rooftop of ROOFTOPS) {
    const rv = vehicles.filter((v) => v.rooftopId === rooftop.id);
    const rd = dv.deals.filter((d) => d.rooftopId === rooftop.id);
    const rooftopDemand = demand.byRooftop[rooftop.id] || { models: [], srp: [], searchTerms: [] };

    const demandBySegment = buildDemandBySegment(rooftopDemand);
    const demandShares = toShares(new Map([...demandBySegment].map(([k, v]) => [k, v.demandIndex])));

    const usedVehicles = rv.filter((v) => v.condition !== 'new');
    const supplyCounts = new Map();
    for (const v of usedVehicles) {
      const k = segmentKey(v.make, v.model);
      supplyCounts.set(k, (supplyCounts.get(k) || 0) + 1);
    }
    const supplyShares = toShares(supplyCounts);

    const health = scoreRooftop({
      vehicles: rv, deals: rd, windowDays: DEAL_WINDOW_DAYS, demandShares, supplyShares,
    });

    // Size the lot to the days-supply target rather than to today's headcount:
    // if we are selling 1.5 used units a day, a 45-day supply is ~68 units.
    const usedRetail = retailDeals(dealsInWindow(rd, DEAL_WINDOW_DAYS)).filter((d) => d.condition !== 'new');
    const dailyRate = usedRetail.length / DEAL_WINDOW_DAYS;
    const targetUnitTotal = dailyRate > 0 ? Math.round(dailyRate * TARGETS.daysSupply.ideal) : usedVehicles.length;

    const buyPlan = buildBuyPlan({
      vehicles: rv, deals: rd, demandBySegment, windowDays: DEAL_WINDOW_DAYS, targetUnitTotal, canonicalNames,
    });
    const diagnosed = diagnoseVins({ vehicles: rv, demandByVin: demand.byVin, windowDays: DEMAND_DAYS });

    rooftopResults.push({
      id: rooftop.id,
      name: rooftop.name,
      shortName: rooftop.shortName,
      city: rooftop.city,
      domain: rooftop.domain,
      health,
      targetUnitTotal,
      buyPlan,
      acquisitionTargets: acquisitionTargets(buyPlan),
      diagnoses: diagnosisSummary(diagnosed),
      units: diagnosed
        .sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0))
        .map((v) => ({
          vin: v.vin, stockNumber: v.stockNumber, year: v.year, make: v.make, model: v.model,
          trim: v.trim, mileage: v.mileage, price: v.price, cost: v.cost, totalCost: v.totalCost,
          ageDays: v.ageDays, ageBand: v.ageBand, vdpViews: v.vdpViews, viewsPerDay: v.viewsPerDay,
          attentionIndex: v.attentionIndex, realPhotoCount: v.realPhotoCount, buyChannel: v.buyChannel,
          priceToMarket: v.priceToMarket, marketDaysSupply: v.marketDaysSupply, condition: v.condition,
          diagnosis: v.diagnosis, diagnosisLabel: v.diagnosisLabel, severity: v.severity,
          recommendedAction: v.recommendedAction, vdpUrl: v.vdpPath ? rooftop.domain + v.vdpPath : null,
        })),
      unmetMakeDemand: [...buildMakeDemand(rooftopDemand)]
        .map(([make, views]) => ({
          make,
          views,
          unitsInStock: usedVehicles.filter((v) => String(v.make).toLowerCase() === make).length,
        }))
        .filter((m) => m.views >= 25)
        .sort((a, b) => b.views - a.views)
        .slice(0, 15),
      searchTerms: (rooftopDemand.searchTerms || []).slice(0, 20),
    });

    log(`  ${rooftop.shortName.padEnd(26)} score ${String(health.score ?? '—').padStart(5)}  ${usedVehicles.length} used units`);
  }

  // 6. Group roll-up --------------------------------------------------------
  const allUsed = vehicles.filter((v) => v.condition !== 'new');
  const groupSupplyCounts = new Map();
  for (const v of allUsed) {
    const k = segmentKey(v.make, v.model);
    groupSupplyCounts.set(k, (groupSupplyCounts.get(k) || 0) + 1);
  }
  const groupHealth = scoreRooftop({
    vehicles,
    deals: dv.deals,
    windowDays: DEAL_WINDOW_DAYS,
    demandShares: toShares(new Map([...groupDemandBySegment].map(([k, v]) => [k, v.demandIndex]))),
    supplyShares: toShares(groupSupplyCounts),
  });

  const groupRetail = retailDeals(dealsInWindow(dv.deals, DEAL_WINDOW_DAYS)).filter((d) => d.condition !== 'new');
  const groupDailyRate = groupRetail.length / DEAL_WINDOW_DAYS;
  const groupTargetTotal = groupDailyRate > 0 ? Math.round(groupDailyRate * TARGETS.daysSupply.ideal) : allUsed.length;
  const groupBuyPlan = buildBuyPlan({
    vehicles, deals: dv.deals, demandBySegment: groupDemandBySegment,
    windowDays: DEAL_WINDOW_DAYS, targetUnitTotal: groupTargetTotal, canonicalNames,
  });

  // Price-band view: where the money and the demand actually sit.
  const priceBands = PRICE_BANDS.map((band) => {
    const units = allUsed.filter((v) => bandForPrice(v.price)?.key === band.key);
    const sold = groupRetail.filter((d) => bandForPrice(d.salePrice)?.key === band.key);
    return {
      key: band.key, label: band.label,
      units: units.length,
      unitShare: round(share(units.length, allUsed.length), 3),
      sold: sold.length,
      soldShare: round(share(sold.length, groupRetail.length), 3),
      avgGross: sold.length ? round(sold.reduce((a, d) => a + d.totalGross, 0) / sold.length) : null,
      avgAge: units.length ? round(units.reduce((a, v) => a + (v.ageDays || 0), 0) / units.length, 1) : null,
      daysSupply: daysSupply(units.length, sold.length, DEAL_WINDOW_DAYS),
    };
  });

  // Buy-channel view: which acquisition source actually produces gross.
  const channels = new Map();
  for (const v of allUsed) {
    if (!v.buyChannel) continue;
    if (!channels.has(v.buyChannel)) channels.set(v.buyChannel, { channel: v.buyChannel, units: 0, totalAge: 0 });
    const c = channels.get(v.buyChannel);
    c.units++;
    c.totalAge += v.ageDays || 0;
  }
  const buyChannels = [...channels.values()].map((c) => ({
    channel: c.channel,
    units: c.units,
    share: round(share(c.units, allUsed.filter((v) => v.buyChannel).length), 3),
    avgAge: round(c.totalAge / c.units, 1),
  })).sort((a, b) => b.units - a.units);

  const payload = {
    generatedAt: new Date().toISOString(),
    // Branding travels with the data so the dashboard bundle stays generic.
    branding: GROUP,
    // The UI renders a persistent banner when this is set. A fictional group's
    // numbers must never be mistaken for a real store's.
    demo: DEMO
      ? {
          active: true,
          message:
            `${GROUP.name} is fictional. Every vehicle, view, deal, and dollar on this page is synthetic — ` +
            'generated to show what the tool does, not what any real dealership is doing.',
        }
      : { active: false },
    windows: { demandDays: DEMAND_DAYS, dealDays: DEAL_WINDOW_DAYS },
    sources: {
      inventory: {
        mode: DEMO ? 'demo' : 'live',
        label: DEMO ? 'Synthetic inventory (demo)' : 'Dealer.com inventory feed',
        modeled: DEMO, units: vehicles.length,
      },
      demand: {
        mode: DEMO ? 'demo' : demandAvailable ? 'live' : 'unavailable',
        label: DEMO ? 'Synthetic web demand (demo)' : 'GA4 / ASC events', modeled: DEMO,
        vinsWithTraffic: demand.byVin.size,
        errors: demand.errors,
        configGaps: demand.configGaps || [],
        unconfigured: demand.unconfigured || [],
      },
      cost: { mode: vauto.mode, label: 'vAuto', modeled: costModeled },
      deals: { mode: dv.mode, label: 'DealerVault', modeled: dealsModeled },
    },
    // Loud, structured warning the UI renders as a banner. A dealer principal
    // must never mistake a modeled gross number for a real one.
    modeledWarning: costModeled || dealsModeled
      ? {
          active: true,
          fields: [costModeled && 'cost / ROI', dealsModeled && 'gross, sales pace, days-to-sell'].filter(Boolean),
          message:
            'Profit and velocity figures are MODELED, not actual. Connect vAuto and DealerVault to replace them.',
        }
      : { active: false },
    thresholds: { targets: TARGETS, demandWeights: DEMAND_WEIGHTS, ageBands: AGE_BANDS.map(({ test, ...b }) => b) },
    group: {
      health: groupHealth,
      targetUnitTotal: groupTargetTotal,
      usedUnits: allUsed.length,
      newUnits: vehicles.length - allUsed.length,
      buyPlan: groupBuyPlan,
      acquisitionTargets: acquisitionTargets(groupBuyPlan, { limit: 30 }),
      priceBands,
      buyChannels,
    },
    rooftops: rooftopResults,
  };

  await mkdir('data', { recursive: true });
  await writeFile('data/latest.json', JSON.stringify(payload, null, 2));
  await mkdir('public', { recursive: true });
  await writeFile('public/data.json', JSON.stringify(payload));

  log(`\n  group score ${groupHealth.score ?? '—'} (${groupHealth.grade.label})`);
  log(`  ${allUsed.length} used units, ${groupBuyPlan.length} segments, ${payload.group.acquisitionTargets.length} acquisition targets`);
  log(`\n  -> data/latest.json  (${round((Date.now() - startedAt) / 1000, 1)}s)\n`);
}

main().catch((e) => {
  console.error('\nBuild failed:', e.message);
  console.error(e.stack);
  process.exit(1);
});
