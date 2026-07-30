// Rooftop registry — the join table for the whole platform.
//
// Every downstream metric keys off `id`. The source systems each name stores
// differently, so the mapping lives here and nowhere else:
//
//   dealercomAccount -> Dealer.com `accountId` on each vehicle record
//   ga4PropertyId    -> GA4 property receiving that store's VDP traffic
//   vautoStoreId     -> vAuto store identifier
//   dealervaultId    -> DealerVault dealer/store code on the DMS feed
//
// Values come from dealer.config.json, which is gitignored — no dealership
// details live in source. See SETUP.md.
//
// A rooftop with no GA4 property still gets full inventory and aging analysis;
// it just contributes no demand signal, and the pipeline reports it as
// unconfigured rather than scoring it as a store nobody visits.
//
// This module is Node-only. The dashboard reads the generated payload, so no
// configuration ever reaches the browser bundle.

import { loadConfig } from './load.js';

const config = loadConfig();

export const GROUP = config.group;
export const INVENTORY_SOURCE = config.inventory;
export const ROOFTOPS = config.rooftops;
export const SUPPLEMENTAL_GA4 = config.supplementalGa4;
export const CONFIG_WARNINGS = config.warnings || [];

export const configuredRooftops = () => ROOFTOPS.filter((r) => r.ga4PropertyId);
export const configuredSupplemental = () => SUPPLEMENTAL_GA4.filter((p) => p.propertyId);

export const byId = (id) => ROOFTOPS.find((r) => r.id === id) || null;
export const byDealercomAccount = (account) =>
  ROOFTOPS.find((r) => r.dealercomAccount === account) || null;
