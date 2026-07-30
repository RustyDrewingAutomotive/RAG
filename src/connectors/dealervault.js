// DealerVault — sold deals and gross.
//
// WHAT THIS ADDS: the sales side. Everything about velocity and profitability
// comes from here — units sold, days to sell, front/back gross. Current
// inventory alone tells you what you own, not whether owning it worked.
//
// DealerVault is a DMS data-distribution service: the dealer authorizes a
// vendor, and DealerVault pushes flat files (usually nightly, over SFTP) with
// the agreed field set. There is no general-purpose query API — which is why
// `csv` is the primary mode here, not a fallback.
//
// Modes, chosen by DEALERVAULT_MODE:
//   csv        Read deal exports from data/dealervault/*.csv. This is how real
//              DealerVault data arrives. Recommended.
//   sftp       Pull from the authorized drop. NOT IMPLEMENTED — see fetchFromSftp().
//   synthetic  Modeled deal history so velocity and gross metrics render before
//              authorization completes. Flagged `modeled: true` throughout.
//
// ---------------------------------------------------------------------------
// CANONICAL CONTRACT — request these fields on the DealerVault feed:
//
//   vin            VIN                              (required)
//   stockNumber    Stock Number / Stock No
//   saleDate       Sale Date / Delivery Date / Contract Date   (required)
//   inventoryDate  Inventory Date / Date In Stock   (gives true days-to-sell)
//   dealType       Deal Type / Sale Type            -> retail | wholesale | fleet
//   frontGross     Front Gross / FE Gross / Vehicle Gross
//   backGross      Back Gross / BE Gross / F&I Gross
//   cost           Unit Cost / Vehicle Cost
//   salePrice      Sale Price / Selling Price
//   store          Store / Dealer Code              (maps to rooftops.dealervaultId)
//   condition      New/Used flag
//
// Wholesale and fleet deals are retained but excluded from retail velocity math —
// dumping an aged unit at auction is not evidence the model retails well.
// ---------------------------------------------------------------------------

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readCsvFile, toNumber, toDate, pick } from './csv.js';
import { ROOFTOPS } from '../config/rooftops.js';
import { makeRng, gaussian } from '../lib/rng.js';

const daysBetween = (a, b) => {
  if (!a || !b) return null;
  const d = (new Date(b) - new Date(a)) / 86400000;
  return Number.isFinite(d) && d >= 0 ? Math.round(d) : null;
};

function normalizeDealType(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('whole')) return 'wholesale';
  if (s.includes('fleet')) return 'fleet';
  return 'retail';
}

async function fetchFromCsv(dir, rooftopByCode) {
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.csv'));
  } catch {
    throw new Error(`DEALERVAULT_MODE=csv but no directory at ${dir}. Drop the deal export there.`);
  }
  if (!files.length) throw new Error(`No CSV files in ${dir}.`);

  const deals = [];
  for (const file of files) {
    for (const row of await readCsvFile(join(dir, file))) {
      const vin = String(pick(row, 'vin') || '').trim().toUpperCase();
      const saleDate = toDate(pick(row, 'saledate', 'deliverydate', 'contractdate'));
      if (vin.length !== 17 || !saleDate) continue;

      const inventoryDate = toDate(pick(row, 'inventorydate', 'dateinstock'));
      const frontGross = toNumber(pick(row, 'frontgross', 'fegross', 'vehiclegross')) ?? 0;
      const backGross = toNumber(pick(row, 'backgross', 'begross', 'fandigross', 'fingross')) ?? 0;
      const storeCode = String(pick(row, 'store', 'dealercode', 'dealername') || '').trim();

      deals.push({
        vin,
        stockNumber: pick(row, 'stocknumber', 'stockno', 'stock'),
        rooftopId: rooftopByCode.get(storeCode) || null,
        saleDate,
        inventoryDate,
        daysToSell: daysBetween(inventoryDate, saleDate),
        dealType: normalizeDealType(pick(row, 'dealtype', 'saletype')),
        condition: String(pick(row, 'condition', 'newused') || '').toLowerCase().includes('new') ? 'new' : 'used',
        frontGross,
        backGross,
        totalGross: frontGross + backGross,
        cost: toNumber(pick(row, 'cost', 'unitcost', 'vehiclecost')),
        salePrice: toNumber(pick(row, 'saleprice', 'sellingprice')),
        modeled: false,
      });
    }
  }
  return { deals, mode: 'csv', files };
}

function fetchFromSftp() {
  // Deliberately unimplemented.
  //
  // The host, path, key, and file layout are issued when DealerVault approves
  // the vendor authorization for this dealer group. Once known, implement this
  // to download the drop and hand the rows to the same parser fetchFromCsv uses
  // — the record shape and everything downstream stays identical.
  throw new Error(
    'DEALERVAULT_MODE=sftp is not implemented — host/path/key are issued at vendor authorization. ' +
      'Use DEALERVAULT_MODE=csv against the delivered files.'
  );
}

/**
 * Modeled deal history.
 *
 * Built backwards from the real lot: sold units are drawn from the same
 * make/model/price distribution the group actually stocks, so segment-level
 * sell-through is directionally sane rather than random. Faster-selling
 * segments are the ones with more real web demand, which is the relationship
 * we expect to see in the true data.
 */
function synthesize(vehicles, demandByModelKey, windowDays = 180) {
  const deals = [];
  const today = new Date();

  // Roughly one sale per 40 days of shelf life per unit on hand — a ~9x turn.
  const monthlyRate = 0.75;
  const targetDeals = Math.round(vehicles.length * monthlyRate * (windowDays / 30));

  const pool = vehicles.filter((v) => v.price);
  if (!pool.length) return { deals, mode: 'synthetic', files: [] };

  for (let i = 0; i < targetDeals; i++) {
    const template = pool[i % pool.length];
    const rng = makeRng(`${template.vin}:deal:${i}`);

    const daysAgo = Math.floor(rng() * windowDays);
    const saleDate = new Date(today.getTime() - daysAgo * 86400000).toISOString().slice(0, 10);

    // Demand pulls days-to-sell down. A model with real web interest moves faster.
    const demand = demandByModelKey.get(`${String(template.make).toLowerCase().replace(/[^a-z0-9]/g, '')}|${String(template.model).toLowerCase().replace(/[^a-z0-9]/g, '')}`) || 0;
    const demandPull = Math.min(18, Math.log10(demand + 1) * 9);
    const daysToSell = Math.max(3, Math.round(gaussian(rng, 44 - demandPull, 22, 3, 160)));

    const inventoryDate = new Date(new Date(saleDate).getTime() - daysToSell * 86400000)
      .toISOString().slice(0, 10);

    const salePrice = Math.round(template.price * (0.94 + rng() * 0.08));
    const cost = Math.round(salePrice * (0.80 + rng() * 0.10));
    // Front gross erodes badly past 60 days — that erosion is the whole reason
    // aging matters, so the model has to reproduce it.
    const agePenalty = daysToSell > 60 ? (daysToSell - 60) * 14 : 0;
    const frontGross = Math.round(gaussian(rng, 1850 - agePenalty, 1100, -2200, 7000));
    const backGross = Math.round(gaussian(rng, 1450, 700, 0, 4500));

    const roll = rng();
    const dealType = roll < 0.88 ? 'retail' : roll < 0.98 ? 'wholesale' : 'fleet';

    deals.push({
      vin: template.vin,
      stockNumber: template.stockNumber,
      rooftopId: template.rooftopId,
      saleDate,
      inventoryDate,
      daysToSell,
      dealType,
      condition: template.condition === 'new' ? 'new' : 'used',
      frontGross,
      backGross,
      totalGross: frontGross + backGross,
      cost,
      salePrice,
      make: template.make,
      model: template.model,
      year: template.year,
      modeled: true,
    });
  }
  return { deals, mode: 'synthetic', files: [] };
}

export async function fetchDealerVault({
  vehicles = [],
  demandByModelKey = new Map(),
  windowDays = 180,
  mode = process.env.DEALERVAULT_MODE || 'synthetic',
  dir = 'data/dealervault',
} = {}) {
  if (mode === 'sftp') return fetchFromSftp();
  if (mode === 'csv') {
    const rooftopByCode = new Map();
    for (const r of ROOFTOPS) if (r.dealervaultId) rooftopByCode.set(r.dealervaultId, r.id);
    return fetchFromCsv(dir, rooftopByCode);
  }
  return synthesize(vehicles, demandByModelKey, windowDays);
}
