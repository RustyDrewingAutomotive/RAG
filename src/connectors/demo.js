// Demo data — a fictional dealer group, generated in place of the live feeds.
//
// WHAT THIS IS FOR: showing the dashboard to someone (or trying it yourself)
// before a single credential exists. `npm run build:demo` swaps this in for the
// Dealer.com inventory sweep and the GA4 demand pull; the vAuto and DealerVault
// connectors already have synthetic modes and are forced into them.
//
// Everything downstream — scoring, buy plan, VIN diagnoses — runs the real code
// path against this data, so what renders is exactly what a live install would
// render, just about cars that do not exist.
//
// The lot is shaped deliberately rather than drawn at random. Each rooftop has a
// different age profile so the scorecard has a spread to show, and the VIN-level
// views are seeded with the three stories the diagnosis engine looks for: aged
// units shoppers keep viewing (priced wrong), aged units nobody views
// (invisible), and fresh units running hot. Without those the demo would be a
// wall of "On track".
//
// Deterministic: seeded by rooftop and index, so two people running the demo
// see the same cars.

import { makeRng, gaussian } from '../lib/rng.js';
import { modelKey } from './ga4.js';

// Price is a 2023-model-year asking price; `pull` is relative shopper interest.
const CATALOG = {
  Toyota: [
    ['Camry', 25000, 1.0], ['Corolla', 20500, 0.9], ['RAV4', 30500, 1.6], ['Highlander', 38000, 1.0],
    ['Tacoma', 38500, 2.1], ['Tundra', 47500, 1.1], ['4Runner', 42500, 1.9], ['Sienna', 40500, 0.8],
    ['Prius', 27500, 0.7], ['Grand Highlander', 49000, 0.9], ['Corolla Cross', 25500, 0.6],
  ],
  Chevrolet: [
    ['Silverado 1500', 43500, 1.7], ['Equinox', 25500, 1.0], ['Tahoe', 56500, 1.1], ['Traverse', 34000, 0.9],
    ['Malibu', 21000, 0.5], ['Trax', 21500, 0.5], ['Colorado', 35500, 1.0], ['Blazer', 31500, 0.6],
    ['Suburban', 59500, 0.7], ['Camaro', 33500, 0.6], ['Corvette', 69500, 1.3], ['Trailblazer', 24500, 0.5],
  ],
  Buick: [['Enclave', 35000, 0.5], ['Encore GX', 24500, 0.4], ['Envision', 29000, 0.4]],
  GMC: [
    ['Sierra 1500', 46500, 1.4], ['Terrain', 26500, 0.6], ['Acadia', 33000, 0.6], ['Yukon', 59500, 0.9],
    ['Canyon', 37000, 0.7],
  ],
  Honda: [
    ['Civic', 23500, 1.3], ['Accord', 27500, 1.0], ['CR-V', 31000, 1.6], ['Pilot', 39000, 1.0],
    ['HR-V', 25500, 0.6], ['Odyssey', 37000, 0.7], ['Ridgeline', 38000, 0.8], ['Passport', 36000, 0.6],
  ],
  // Off-brand units that arrive as trades.
  Ford: [['F-150', 42000, 1.8], ['Escape', 24500, 0.5], ['Explorer', 35000, 0.7], ['Mustang', 32000, 0.8]],
  Jeep: [['Grand Cherokee', 36000, 0.9], ['Wrangler', 38500, 1.5]],
  Ram: [['1500', 41500, 1.2]],
  Nissan: [['Rogue', 25500, 0.6], ['Altima', 22000, 0.5]],
  Subaru: [['Outback', 29500, 0.9], ['Forester', 28500, 0.8]],
  Hyundai: [['Elantra', 20000, 0.6], ['Tucson', 27000, 0.8], ['Santa Fe', 30000, 0.6]],
  Kia: [['Sorento', 30000, 0.6], ['Telluride', 40000, 1.3]],
  Mazda: [['CX-5', 27500, 0.8]],
  Tesla: [['Model 3', 31000, 1.0]],
  Dodge: [['Durango', 36000, 0.6], ['Charger', 30000, 0.7]],
  Volkswagen: [['Tiguan', 26500, 0.4]],
  Lexus: [['RX', 45000, 0.9]],
};

const TRIMS = {
  Toyota: ['LE', 'XLE', 'SE', 'XSE', 'Limited', 'TRD Off-Road', 'TRD Sport', 'SR5', 'Platinum'],
  Chevrolet: ['LS', 'LT', 'RST', 'Premier', 'LTZ', 'Z71', 'High Country', '2LT', 'Trail Boss'],
  Buick: ['Preferred', 'Essence', 'Avenir'],
  GMC: ['Elevation', 'SLE', 'SLT', 'AT4', 'Denali'],
  Honda: ['LX', 'Sport', 'EX', 'EX-L', 'Touring', 'Elite'],
  Ford: ['XL', 'XLT', 'Lariat', 'King Ranch', 'ST', 'GT', 'Titanium'],
  Jeep: ['Sport', 'Sahara', 'Rubicon', 'Laredo', 'Limited', 'Altitude'],
  Ram: ['Tradesman', 'Big Horn', 'Laramie', 'Rebel', 'Limited'],
  Nissan: ['S', 'SV', 'SL', 'Platinum'],
  Subaru: ['Premium', 'Limited', 'Touring', 'Wilderness', 'Onyx'],
  Hyundai: ['SE', 'SEL', 'Limited', 'N Line'],
  Kia: ['LX', 'S', 'EX', 'SX', 'SX Prestige'],
  Mazda: ['Select', 'Preferred', 'Premium', 'Turbo'],
  Tesla: ['Standard Range', 'Long Range', 'Performance'],
  Dodge: ['SXT', 'GT', 'R/T', 'Citadel'],
  Volkswagen: ['S', 'SE', 'SEL'],
  Lexus: ['Base', 'Premium', 'F Sport', 'Luxury'],
  default: ['Base', 'Premium', 'Limited', 'Sport'],
};

const COLORS = ['White', 'Black', 'Silver', 'Gray', 'Blue', 'Red', 'Green', 'Beige'];

/**
 * Per-rooftop recipe: which brands it franchises, how many units it carries, and
 * the age mixture that gives each store a different scorecard story.
 *
 *   ageMix:   [share under 45d, share 46-75d, share 76-170d]
 *   photoMix: [share fully photographed, share partially] — the rest is stock art
 */
const RECIPES = {
  toyota: {
    franchise: ['Toyota'],
    trades: ['Honda', 'Ford', 'Chevrolet', 'Jeep', 'Nissan', 'Subaru', 'Hyundai', 'Kia', 'Mazda', 'Lexus'],
    usedUnits: 118, newUnits: 64, tradeShare: 0.30, ageMix: [0.74, 0.18, 0.08], photoMix: [0.86, 0.09], trafficScale: 1.25,
  },
  chevy: {
    franchise: ['Chevrolet', 'Buick', 'GMC'],
    trades: ['Ford', 'Ram', 'Jeep', 'Honda', 'Nissan', 'Dodge', 'Hyundai'],
    usedUnits: 104, newUnits: 88, tradeShare: 0.28, ageMix: [0.50, 0.26, 0.24], photoMix: [0.64, 0.20], trafficScale: 0.85,
  },
  honda: {
    franchise: ['Honda'],
    trades: ['Toyota', 'Mazda', 'Subaru', 'Hyundai', 'Kia', 'Nissan', 'Ford', 'Tesla', 'Volkswagen'],
    usedUnits: 86, newUnits: 52, tradeShare: 0.34, ageMix: [0.62, 0.24, 0.14], photoMix: [0.80, 0.11], trafficScale: 1.0,
  },
};

// Segments shoppers filter for that the store does not stock — the headline
// case for the buy plan. Views are SRP filter selections over the window.
const UNSTOCKED_SRP = {
  toyota: [
    ['Jeep', 'Wrangler', 640], ['Ford', 'Bronco', 470], ['Toyota', 'Land Cruiser', 390],
    ['Subaru', 'Crosstrek', 310], ['Tesla', 'Model Y', 260], ['Ford', 'Maverick', 350],
  ],
  chevy: [
    ['Toyota', 'Tacoma', 720], ['Toyota', '4Runner', 560], ['Ford', 'Bronco', 410],
    ['Chevrolet', 'Silverado 2500HD', 480], ['Jeep', 'Gladiator', 230], ['Ford', 'F-250', 300],
  ],
  honda: [
    ['Toyota', 'Tacoma', 610], ['Toyota', '4Runner', 450], ['Jeep', 'Wrangler', 420],
    ['Ford', 'Maverick', 520], ['Honda', 'Civic Type R', 180], ['Subaru', 'Outback', 290],
  ],
};

// Make-only filters ("show me Fords"): real demand that names no model.
const MAKE_SRP = {
  toyota: [['Toyota', 4100], ['Ford', 690], ['Jeep', 560], ['Honda', 480], ['Subaru', 420], ['Lexus', 330], ['Tesla', 210], ['Ram', 190]],
  chevy: [['Chevrolet', 3300], ['GMC', 1400], ['Ford', 880], ['Toyota', 760], ['Ram', 540], ['Jeep', 470], ['Buick', 310], ['Dodge', 220]],
  honda: [['Honda', 3500], ['Toyota', 900], ['Ford', 520], ['Subaru', 440], ['Jeep', 410], ['Mazda', 300], ['Kia', 260], ['Tesla', 240]],
};

const SEARCH_TERMS = {
  toyota: [['tacoma', 312], ['4runner', 268], ['trd pro', 141], ['tundra', 133], ['rav4 hybrid', 127], ['under 20000', 118], ['sienna', 96], ['wrangler', 88], ['awd', 84], ['third row', 71], ['land cruiser', 66], ['f-150', 58], ['hybrid', 55], ['manual', 31]],
  chevy: [['silverado', 341], ['tahoe', 226], ['corvette', 204], ['z71', 162], ['duramax', 149], ['tacoma', 133], ['4runner', 118], ['trail boss', 104], ['denali', 97], ['under 15000', 92], ['suburban', 86], ['2500', 79], ['bronco', 64], ['camaro', 52]],
  honda: [['cr-v', 288], ['civic', 251], ['pilot', 172], ['accord', 160], ['tacoma', 151], ['under 15000', 140], ['odyssey', 108], ['maverick', 97], ['hybrid', 92], ['ridgeline', 74], ['type r', 63], ['awd', 60], ['4runner', 57], ['si', 39]],
};

// VIN alphabet excludes I, O, Q like the real standard.
const VIN_CHARS = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
const WMI = {
  Toyota: '4T1', Chevrolet: '1GC', Buick: '5GA', GMC: '3GT', Honda: '1HG', Ford: '1FT', Jeep: '1C4',
  Ram: '1C6', Nissan: '1N4', Subaru: '4S4', Hyundai: '5NP', Kia: '5XY', Mazda: 'JM3', Tesla: '5YJ',
  Dodge: '1C3', Volkswagen: '3VV', Lexus: '2T2',
};

function makeVin(rng, make, year) {
  let vin = WMI[make] || '1G1';
  for (let i = 0; i < 6; i++) vin += VIN_CHARS[Math.floor(rng() * VIN_CHARS.length)];
  vin += 'X'; // check digit slot
  vin += 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789'.charAt(year - 2010 + 10); // model-year code (approximate)
  for (let i = 0; i < 7; i++) vin += VIN_CHARS[Math.floor(rng() * VIN_CHARS.length)];
  return vin.slice(0, 17);
}

const pickWeighted = (rng, items, weightOf) => {
  const total = items.reduce((a, it) => a + weightOf(it), 0);
  let roll = rng() * total;
  for (const it of items) {
    roll -= weightOf(it);
    if (roll <= 0) return it;
  }
  return items[items.length - 1];
};

function drawAge(rng, [under45, mid]) {
  const roll = rng();
  if (roll < under45) return Math.floor(rng() * 46);
  if (roll < under45 + mid) return 46 + Math.floor(rng() * 30);
  return 76 + Math.floor(rng() ** 1.4 * 95);
}

function buildUnit({ rng, rooftop, recipe, index, asOf, condition }) {
  const brands = condition === 'new' || rng() > recipe.tradeShare ? recipe.franchise : recipe.trades;
  const make = brands[Math.floor(rng() * brands.length)];
  const [model, basePrice, pull] = pickWeighted(rng, CATALOG[make], (m) => m[2]);

  const year = condition === 'new'
    ? 2025 + (rng() < 0.6 ? 1 : 0)
    : 2026 - Math.min(9, Math.floor(gaussian(rng, 3.2, 2.2, 1, 9)));
  const carAge = Math.max(0, 2026 - year);
  const mileage = condition === 'new'
    ? Math.round(5 + rng() * 40)
    : Math.round(Math.max(1500, gaussian(rng, carAge * 12500 + 2500, 7000, 1500, 160000)));

  // Depreciation curve plus normal dealer-to-dealer spread.
  const price = Math.round(
    (basePrice * (condition === 'new' ? 1.12 : Math.max(0.28, 0.96 ** carAge * (1 - carAge * 0.06))) * (0.9 + rng() * 0.2)) / 100
  ) * 100 - 1;

  const ageDays = condition === 'new' ? Math.floor(rng() * 120) : drawAge(rng, recipe.ageMix);
  const inventoryDate = new Date(asOf.getTime() - ageDays * 86400000).toISOString().slice(0, 10);

  // Merchandising: most units are shot; a slice is stock art only.
  const photoRoll = rng();
  const [full, partial] = recipe.photoMix;
  const realPhotoCount =
    photoRoll < full ? 18 + Math.floor(rng() * 28) : photoRoll < full + partial ? 8 + Math.floor(rng() * 9) : Math.floor(rng() * 5);

  const trims = TRIMS[make] || TRIMS.default;
  const stockPrefix = rooftop.shortName[0].toUpperCase();

  return {
    vin: makeVin(rng, make, year),
    uuid: null,
    stockNumber: `${stockPrefix}${String(24000 + index * 7 + Math.floor(rng() * 5)).slice(-5)}${condition === 'new' ? '' : rng() < 0.5 ? 'A' : 'B'}`,
    rooftopId: rooftop.id,
    condition: condition === 'new' ? 'new' : recipe.franchise.includes(make) && rng() < 0.45 ? 'certified' : 'used',
    certified: false,
    year, make, model,
    trim: trims[Math.floor(rng() * trims.length)],
    bodyStyle: null,
    drivetrain: rng() < 0.55 ? 'AWD' : 'FWD',
    exteriorColor: COLORS[Math.floor(rng() * COLORS.length)],
    mileage,
    price,
    inventoryDate,
    ageDays,
    status: 'Live',
    offSite: false,
    imageCount: Math.max(realPhotoCount, 1),
    realPhotoCount,
    hasRealPhotos: realPhotoCount > 0,
    vdpPath: null,
    cost: null, reconCost: null, buyChannel: null, priceToMarket: null, costToMarket: null, marketDaysSupply: null,
    // Demand-generation hints, stripped before the payload is written.
    _pull: pull,
  };
}

export function synthesizeInventory({ rooftops, asOf = new Date() }) {
  const vehicles = [];
  for (const rooftop of rooftops) {
    const recipe = RECIPES[rooftop.id] || RECIPES.honda;
    const rng = makeRng(`demo:${rooftop.id}`);
    for (let i = 0; i < recipe.usedUnits; i++) vehicles.push(buildUnit({ rng, rooftop, recipe, index: i, asOf, condition: 'used' }));
    for (let i = 0; i < recipe.newUnits; i++) vehicles.push(buildUnit({ rng, rooftop, recipe, index: recipe.usedUnits + i, asOf, condition: 'new' }));
  }
  return { vehicles, sourceTotal: vehicles.length, fetchedAt: asOf.toISOString(), demo: true };
}

/**
 * Website demand in the exact shape fetchDemand() returns.
 *
 * VIN views are drawn from segment pull, price, and freshness, then a share of
 * units is pushed off the median in each direction so the diagnosis engine has
 * real cases to find. Model and SRP demand are aggregated from those views the
 * way GA4 would report them — lowercase, because ASC parameters arrive lowercase.
 */
export function synthesizeDemand({ vehicles, rooftops, days = 30 }) {
  const byVin = new Map();
  const byRooftop = {};

  for (const rooftop of rooftops) {
    const recipe = RECIPES[rooftop.id] || RECIPES.honda;
    const rng = makeRng(`demo:demand:${rooftop.id}`);
    const units = vehicles.filter((v) => v.rooftopId === rooftop.id && v.condition !== 'new');

    const models = new Map();
    for (const v of units) {
      const exposure = Math.max(1, Math.min(v.ageDays, days));
      // Cheaper cars and fresh arrivals draw more eyes; interest decays with age.
      const priceFactor = Math.max(0.45, 1.5 - v.price / 45000);
      const freshness = v.ageDays <= 14 ? 1.5 : v.ageDays <= 30 ? 1.1 : 0.8;
      let perDay = 2.4 * recipe.trafficScale * v._pull * priceFactor * freshness * Math.exp(gaussian(rng, 0, 0.45, -1.2, 1.2));

      // The three stories. Aged units split into "looked at and passed over" and
      // "never seen"; a slice of fresh units runs hot.
      const story = rng();
      if (v.ageDays >= 45) {
        if (story < 0.38) perDay *= 2.6;
        else if (story < 0.72) perDay *= 0.18;
      } else if (v.ageDays >= 30) {
        if (story < 0.40) perDay *= 0.35;
      } else if (story < 0.16) {
        perDay *= 2.4;
      }
      if (v.realPhotoCount < 8) perDay *= 0.4;

      const views = Math.max(0, Math.round(perDay * exposure));
      byVin.set(v.vin, views);

      const key = modelKey(v.make, v.model);
      if (!models.has(key)) {
        models.set(key, { key, make: v.make.toLowerCase(), model: v.model.toLowerCase(), vdpViews: 0, leads: 0, calls: 0, conditions: ['used'] });
      }
      models.get(key).vdpViews += views;
    }

    // Leads and calls run at realistic ratios to VDP traffic.
    for (const m of models.values()) {
      m.leads = Math.round(m.vdpViews * (0.010 + rng() * 0.012));
      m.calls = Math.round(m.vdpViews * (0.006 + rng() * 0.008));
    }

    const srp = [];
    for (const m of models.values()) {
      srp.push({ key: m.key, make: m.make, model: m.model, isUsed: true, views: Math.round(m.vdpViews * (0.5 + rng() * 0.6)) });
    }
    for (const [make, model, views] of UNSTOCKED_SRP[rooftop.id] || []) {
      const key = modelKey(make, model);
      if (models.has(key)) continue; // a trade happened to land; keep the demo honest
      srp.push({ key, make: make.toLowerCase(), model: model.toLowerCase(), isUsed: true, views });
    }
    for (const [make, views] of MAKE_SRP[rooftop.id] || []) {
      srp.push({ key: modelKey(make, null), make: make.toLowerCase(), model: null, isUsed: true, views });
    }

    byRooftop[rooftop.id] = {
      models: [...models.values()],
      srp,
      searchTerms: (SEARCH_TERMS[rooftop.id] || []).map(([term, count]) => ({ term, count })),
      vinCount: units.length,
    };
  }

  return {
    byVin, byRooftop, supplemental: [], windowDays: days,
    errors: [], configGaps: [], unconfigured: [],
    fetchedAt: new Date().toISOString(),
    demo: true,
  };
}
