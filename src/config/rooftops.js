// Rooftop registry — the join table for the whole platform.
//
// Every downstream metric keys off `id`. The three source systems each name our
// stores differently, so the mapping lives here and nowhere else:
//
//   dealercomAccount -> Dealer.com `accountId` on each vehicle record
//   ga4PropertyId    -> GA4 property that receives that store's VDP traffic
//   vautoStoreId     -> vAuto store identifier (fill in when API access lands)
//   dealervaultId    -> DealerVault dealer/store code on the DMS feed
//
// Verified against the live inventory feed 2026-07-30: four rooftops syndicate
// vehicles. Collision and Auto Glass carry no inventory and are excluded.
//
// GA4 property IDs come from the environment rather than living in source, so
// this file stays publishable. A rooftop with no configured property still gets
// full inventory and aging analysis — it just contributes no demand signal, and
// the pipeline says so rather than silently scoring it as having zero traffic.
// See .env.example for the variable names.
//
// This module is imported by the Node pipeline only. The dashboard reads the
// generated payload, so no property ID ever reaches the browser bundle.

const env = (key) => {
  const v = process.env[key];
  return v && v.trim() ? v.trim() : null;
};

export const ROOFTOPS = [
  {
    id: 'toyota',
    name: 'Rusty Drewing Toyota',
    shortName: 'Toyota',
    brands: ['Toyota'],
    city: 'Jefferson City',
    dealercomAccount: 'rustydrewingtoyotajeffersoncity',
    domain: 'https://www.rustydrewingtoyota.com',
    ga4PropertyId: env('GA4_PROPERTY_TOYOTA'),
    vautoStoreId: null,
    dealervaultId: null,
  },
  {
    id: 'chevy',
    name: 'Rusty Drewing Chevrolet Buick GMC Cadillac',
    shortName: 'Chevy/Buick/GMC/Cadillac',
    brands: ['Chevrolet', 'Buick', 'GMC', 'Cadillac'],
    city: 'Jefferson City',
    dealercomAccount: 'rustydrewingchevroletbjeffersoncity',
    domain: 'https://www.rustydrewingchevroletbuickgmc.com',
    ga4PropertyId: env('GA4_PROPERTY_CHEVY'),
    vautoStoreId: null,
    dealervaultId: null,
  },
  {
    id: 'bmw',
    name: 'BMW of Columbia',
    shortName: 'BMW',
    brands: ['BMW'],
    city: 'Columbia',
    dealercomAccount: 'bmwofcolumbiabmw',
    domain: 'https://www.columbiabmw.com',
    ga4PropertyId: env('GA4_PROPERTY_BMW'),
    vautoStoreId: null,
    dealervaultId: null,
  },
  {
    id: 'mercedes',
    name: 'Mercedes-Benz of Columbia',
    shortName: 'Mercedes-Benz',
    brands: ['Mercedes-Benz'],
    city: 'Columbia',
    dealercomAccount: 'mercedesbenzofcolumbiamb',
    domain: 'https://www.columbiamercedesbenz.com',
    ga4PropertyId: env('GA4_PROPERTY_MERCEDES'),
    vautoStoreId: null,
    dealervaultId: null,
  },
];

// Standalone GA4 properties that carry used-car shopping traffic but are not a
// rooftop of their own. Their VDP views are attributed to whichever rooftop owns
// the VIN, so they widen demand coverage without double-counting a store.
export const SUPPLEMENTAL_GA4 = [
  { id: 'preowned', name: 'Rusty Drewing Pre-Owned', propertyId: env('GA4_PROPERTY_PREOWNED') },
  { id: 'groupsite', name: 'rustydrewing.com (group site)', propertyId: env('GA4_PROPERTY_GROUPSITE') },
];

// GA4_PROPERTY_ROLLUP is the all-rooftop ROLLUP property. Including it would
// double-count every session, so it is deliberately absent from both lists above
// and is exported only so nothing else re-adds it by mistake.
export const GA4_ROLLUP_PROPERTY_ID = env('GA4_PROPERTY_ROLLUP');

export const configuredRooftops = () => ROOFTOPS.filter((r) => r.ga4PropertyId);
export const configuredSupplemental = () => SUPPLEMENTAL_GA4.filter((p) => p.propertyId);

export const byId = (id) => ROOFTOPS.find((r) => r.id === id) || null;
export const byDealercomAccount = (account) =>
  ROOFTOPS.find((r) => r.dealercomAccount === account) || null;
