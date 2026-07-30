// Live inventory from the Dealer.com ws-inv-data endpoint.
//
// Ported from rustydrewing-ai-layer/src/fetch-inventory.js, which was verified
// live on 2026-07-30 (932 VINs in ~4s). One sweep from the Toyota origin returns
// every rooftop the group syndicates, so we do not query per store.
//
// This is the inventory source of record UNTIL vAuto API access lands. It gives
// us VIN, price, lot-arrival date, and photos. It does NOT give us cost — which
// is why every profit metric downstream is gated on the vAuto/DealerVault
// connectors rather than computed from a guess.

import { byDealercomAccount } from '../config/rooftops.js';

const SOURCE = {
  origin: 'https://www.rustydrewingtoyota.com',
  path: '/api/widget/ws-inv-data/getInventory',
  siteId: 'rustydrewingtoyotajeffersoncity',
  pageAlias: 'INVENTORY_LISTING_DEFAULT_AUTO_ALL',
  pageId: 'v9_INVENTORY_SEARCH_RESULTS_AUTO_ALL_V1_1',
  windowId: 'inventory-data-bus1',
  widgetName: 'ws-inv-data',
  pageSize: 100,
  delayMs: 250,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(start) {
  const res = await fetch(SOURCE.origin + SOURCE.path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent':
        'RustyDrewingUCIntelligence/0.1 (+https://www.rustydrewing.com; first-party inventory sync)',
      Referer: SOURCE.origin + '/new-inventory/index.htm',
    },
    body: JSON.stringify({
      siteId: SOURCE.siteId,
      locale: 'en_US',
      device: 'DESKTOP',
      pageAlias: SOURCE.pageAlias,
      pageId: SOURCE.pageId,
      windowId: SOURCE.windowId,
      widgetName: SOURCE.widgetName,
      // Both values MUST be strings inside arrays. A bare number here silently
      // falls back to 18 records per page and the sweep quietly under-reports.
      inventoryParameters: {
        start: [String(start)],
        pageSize: [String(SOURCE.pageSize)],
      },
      includePricing: true,
      flags: {},
    }),
  });
  if (!res.ok) throw new Error(`ws-inv-data returned ${res.status} at start=${start}`);
  return res.json();
}

const pairsToObject = (list) => {
  const out = {};
  for (const item of list || []) {
    if (!item?.name) continue;
    out[item.name] = item.value;
    if (item.normalizedValue) out[`${item.name}Normalized`] = item.normalizedValue;
  }
  return out;
};

const money = (value) => {
  if (value == null) return null;
  const n = Number(String(value).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

function finalPriceOf(pricing) {
  const ladder = pricing?.dprice || [];
  const find = (kind) => money(ladder.find((d) => d.typeClass === kind)?.value);
  const finalLine = ladder.find((d) => d.isFinalPrice);
  const asking = find('askingPrice') ?? money(pricing?.retailPrice);
  return money(finalLine?.value) ?? find('internetPrice') ?? asking;
}

// Dealer.com stores the lot-arrival date as MM/DD/YYYY. This is our age clock
// until vAuto supplies a true inventory date.
function parseInventoryDate(raw) {
  if (!raw) return null;
  const m = String(raw).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const [, mm, dd, yyyy] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * Dealer.com marks images `provider: "ACTUAL_PHOTO"` even when they are OEM
 * stock art or a shared "photos coming soon" placeholder. On this feed a single
 * placeholder is attached to ~100 VINs while still claiming to be a photograph.
 * Left uncorrected, the merchandising score rewards cars that have no pictures.
 */
const STOCK_PATH = /generic-|OEM_VIN_STOCK_PHOTOS/i;
const SHARED_IMAGE_LIMIT = 3;

function countRealPhotos(vehicles) {
  const uses = new Map();
  for (const v of vehicles) {
    for (const url of v._imageUrls) uses.set(url, (uses.get(url) || 0) + 1);
  }
  for (const v of vehicles) {
    v.realPhotoCount = v._imageUrls.filter(
      (url) => !STOCK_PATH.test(url) && (uses.get(url) || 0) <= SHARED_IMAGE_LIMIT
    ).length;
    v.hasRealPhotos = v.realPhotoCount > 0;
    delete v._imageUrls;
  }
  return vehicles;
}

function normalize(raw) {
  if (!raw?.vin) return null;
  const rooftop = byDealercomAccount(raw.accountId);
  // A vehicle from an account we do not model (rare, but the feed can carry
  // syndication partners) has no home store, so drop it rather than mis-attribute.
  if (!rooftop) return null;

  const specs = pairsToObject(raw.trackingAttributes);
  const odometer = specs.odometer != null ? Number(String(specs.odometer).replace(/[^0-9]/g, '')) : null;

  return {
    vin: raw.vin,
    uuid: raw.uuid || null, // join key to GA4 VDP page paths
    stockNumber: raw.stockNumber || null,
    rooftopId: rooftop.id,

    condition: raw.type === 'new' ? 'new' : raw.certified ? 'certified' : 'used',
    certified: Boolean(raw.certified),
    year: raw.year ?? null,
    make: raw.make || null,
    model: raw.model || null,
    trim: raw.trim || null,
    bodyStyle: raw.bodyStyle || null,
    drivetrain: specs.driveLine || null,
    exteriorColor: specs.exteriorColorNormalized || specs.exteriorColor || null,
    mileage: Number.isFinite(odometer) ? odometer : null,

    price: finalPriceOf(raw.pricing),
    inventoryDate: parseInventoryDate(raw.inventoryDate),
    status: raw.status || null,
    offSite: Boolean(raw.offSite),

    _imageUrls: (raw.images || []).map((i) => i.uri).filter(Boolean),
    imageCount: (raw.images || []).length,
    vdpPath: raw.link || null,

    // Filled by the vAuto connector when credentials are present.
    cost: null,
    reconCost: null,
    buyChannel: null,
    priceToMarket: null,
    costToMarket: null,
    marketDaysSupply: null,
  };
}

export async function fetchInventory({ onProgress } = {}) {
  const first = await fetchPage(0);
  const total = first.pageInfo?.totalCount ?? 0;

  const seen = new Map();
  const absorb = (page) => {
    for (const raw of page.inventory || []) {
      const v = normalize(raw);
      // Pages overlap slightly at the boundaries — dedupe by VIN.
      if (v && !seen.has(v.vin)) seen.set(v.vin, v);
    }
  };

  absorb(first);
  onProgress?.(seen.size, total);

  for (let start = SOURCE.pageSize; start < total; start += SOURCE.pageSize) {
    await sleep(SOURCE.delayMs);
    absorb(await fetchPage(start));
    onProgress?.(seen.size, total);
  }

  return {
    vehicles: countRealPhotos([...seen.values()]),
    sourceTotal: total,
    fetchedAt: new Date().toISOString(),
  };
}
