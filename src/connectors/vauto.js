// vAuto — inventory cost and market position.
//
// WHAT THIS ADDS that the website feed cannot: acquisition cost, reconditioning,
// buy channel, and the three market metrics (price to market, cost to market,
// market days supply). Without it the platform can measure velocity and demand
// but not profit.
//
// Three modes, chosen by VAUTO_MODE:
//
//   csv        Read scheduled exports from data/vauto/*.csv. Works today, needs
//              no vendor approval. This is the recommended starting mode.
//   api        Live pull. NOT IMPLEMENTED — see the note in fetchFromApi().
//   synthetic  Modeled values so the platform runs end to end before access
//              lands. Every record is flagged `modeled: true` and the UI labels
//              it. Never present synthetic gross to a manager as fact.
//
// ---------------------------------------------------------------------------
// CANONICAL CONTRACT — the export must yield these fields, under any of the
// listed header aliases. Set up the vAuto scheduled report to include them:
//
//   vin           VIN / Vehicle Identification Number      (required, joins everything)
//   cost          Unit Cost / Vehicle Cost / Inventory Cost
//   reconCost     Recon / Reconditioning Cost / Recon Total
//   buyChannel    Source / Acquisition Source / Purchase Type
//                   -> trade, auction, street, lease-return, service-drive
//   inventoryDate Inventory Date / Date In Stock / In-Service Date
//   daysInStock   Age / Days In Stock / DIS
//   priceToMarket Price to Market % / % to Market
//   costToMarket  Cost to Market %
//   marketDaysSupply  Market Days Supply / MDS
//   store         Store / Rooftop / Dealer Name  (maps to rooftops.vautoStoreId)
// ---------------------------------------------------------------------------

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readCsvFile, toNumber, toDate, pick } from './csv.js';
import { ROOFTOPS } from '../config/rooftops.js';
import { makeRng } from '../lib/rng.js';

const BUY_CHANNELS = ['trade', 'auction', 'street', 'lease-return', 'service-drive'];

function normalizeChannel(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();
  if (s.includes('trade')) return 'trade';
  if (s.includes('auction') || s.includes('wholesale')) return 'auction';
  if (s.includes('street') || s.includes('purchase') || s.includes('acquisition')) return 'street';
  if (s.includes('lease')) return 'lease-return';
  if (s.includes('service')) return 'service-drive';
  return null;
}

async function fetchFromCsv(dir) {
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.csv'));
  } catch {
    throw new Error(`VAUTO_MODE=csv but no directory at ${dir}. Drop the scheduled export there.`);
  }
  if (!files.length) throw new Error(`No CSV files in ${dir}.`);

  const byVin = new Map();
  for (const file of files) {
    for (const row of await readCsvFile(join(dir, file))) {
      const vin = String(pick(row, 'vin', 'vehicleidentificationnumber') || '').trim().toUpperCase();
      if (vin.length !== 17) continue;
      byVin.set(vin, {
        vin,
        cost: toNumber(pick(row, 'cost', 'unitcost', 'vehiclecost', 'inventorycost')),
        reconCost: toNumber(pick(row, 'recon', 'reconcost', 'reconditioningcost', 'recontotal')),
        buyChannel: normalizeChannel(pick(row, 'source', 'acquisitionsource', 'purchasetype', 'buychannel')),
        inventoryDate: toDate(pick(row, 'inventorydate', 'dateinstock', 'inservicedate')),
        daysInStock: toNumber(pick(row, 'age', 'daysinstock', 'dis')),
        priceToMarket: toNumber(pick(row, 'pricetomarket', 'tomarket', 'pricetomarketpercent')),
        costToMarket: toNumber(pick(row, 'costtomarket', 'costtomarketpercent')),
        marketDaysSupply: toNumber(pick(row, 'marketdayssupply', 'mds')),
        modeled: false,
      });
    }
  }
  return { byVin, mode: 'csv', files };
}

function fetchFromApi() {
  // Deliberately unimplemented.
  //
  // vAuto sits behind Cox Automotive's Bridge/partner program; the endpoint,
  // auth flow, and field names are issued per-integration when the dealer's
  // API access is provisioned. Guessing an endpoint here would produce code
  // that looks authoritative and silently returns nothing.
  //
  // TO WIRE THIS UP: once Cox provisions access, implement this function to
  // return the same `{ byVin: Map<vin, record> }` shape as fetchFromCsv above.
  // Nothing downstream needs to change.
  throw new Error(
    'VAUTO_MODE=api is not implemented — Cox/vAuto API access is provisioned per dealer. ' +
      'Use VAUTO_MODE=csv with a scheduled export until credentials and endpoint docs are in hand.'
  );
}

/**
 * Modeled cost and market position.
 *
 * Anchored on the real asking price from the website feed, so the shape of the
 * numbers tracks the actual lot instead of inventing a fictional one. Seeded by
 * VIN so a given car returns the same figures on every run — a dashboard whose
 * numbers move when nothing changed teaches managers to distrust it.
 */
function synthesize(vehicles) {
  const byVin = new Map();
  for (const v of vehicles) {
    if (!v.price) continue;
    const rng = makeRng(v.vin);

    // Cost-to-market runs tighter on franchise-brand CPO and looser on aged trades.
    const costRatio = 0.80 + rng() * 0.10;           // 80-90% of asking
    const cost = Math.round(v.price * costRatio);
    const reconCost = Math.round(300 + rng() * 2200);

    // Trades dominate a franchise store's used supply; auction fills the gaps.
    const roll = rng();
    const buyChannel =
      roll < 0.46 ? 'trade' : roll < 0.74 ? 'auction' : roll < 0.86 ? 'lease-return'
      : roll < 0.95 ? 'street' : 'service-drive';

    byVin.set(v.vin, {
      vin: v.vin,
      cost,
      reconCost,
      buyChannel,
      inventoryDate: v.inventoryDate,
      daysInStock: null,
      priceToMarket: Math.round((94 + rng() * 10) * 10) / 10,   // 94-104%
      costToMarket: Math.round((82 + rng() * 10) * 10) / 10,    // 82-92%
      marketDaysSupply: Math.round(20 + rng() * 70),
      modeled: true,
    });
  }
  return { byVin, mode: 'synthetic', files: [] };
}

export async function fetchVauto({ vehicles, mode = process.env.VAUTO_MODE || 'synthetic', dir = 'data/vauto' } = {}) {
  if (mode === 'api') return fetchFromApi();
  if (mode === 'csv') return fetchFromCsv(dir);
  return synthesize(vehicles);
}

export { BUY_CHANNELS };
