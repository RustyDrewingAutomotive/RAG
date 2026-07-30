# Used Car Intelligence — Rusty Drewing Automotive Group

An in-house replacement for [Agile Auto](https://www.agileauto.io/): inventory
health scoring, a demand-driven buy plan, and VIN-level diagnostics across all
four rooftops.

The thing it does that vAuto cannot: it joins **website demand** to inventory and
sales, so the buy plan is driven by what shoppers are actually looking for —
including models we do not stock at all, which are invisible to any tool that
only reads what you already own.

```bash
npm install
cp .env.example .env   # then fill in GA4 credentials and property IDs
npm run build:data     # ETL -> data/latest.json + public/data.json
npm run dev            # dashboard at http://localhost:5180
npm test               # 29 unit tests over the metrics and scoring engines
```

No credentials, property IDs, or dealership data live in this repo — all of it
comes from `.env`, which is gitignored. See [`.env.example`](.env.example).

## Status

| Source | What it feeds | State |
|---|---|---|
| **Dealer.com inventory feed** | VIN, price, lot date, photos, rooftop | **Live** — 933 units, no credentials needed |
| **GA4 / ASC events** | VDP views per VIN, leads, calls, SRP filter demand | **Live** — 2,255 VINs with traffic |
| **vAuto** | Cost, recon, buy channel, price/cost to market, MDS | Modeled — see below |
| **DealerVault** | Sold deals, front/back gross, days to sell | Modeled — see below |

Everything computed from the two live sources is real and trustworthy today:
**age and aging risk, demand, demand-to-supply gaps, merchandising, and every
VIN diagnosis.** Gross, ROI, turn, and days-to-sell are modeled placeholders and
are labeled as such in the UI, on every affected stat, plus a page banner.

## Connecting the real profit data

Both connectors already work — they just need the files. Switch modes in `.env`.

### vAuto → `VAUTO_MODE=csv`

Set up a vAuto scheduled report containing the fields listed at the top of
[`src/connectors/vauto.js`](src/connectors/vauto.js) and save the export to
`data/vauto/`. Header aliases are handled, so the default column names from a
standard inventory export should parse without edits.

Minimum useful set: `VIN`, `Cost`, `Recon`, `Source`, `Inventory Date`.
Nice to have: `Price to Market %`, `Cost to Market %`, `Market Days Supply`.

`VAUTO_MODE=api` is intentionally unimplemented — Cox provisions vAuto API
access per dealer, and the endpoint and field names come with that provisioning.
When they arrive, implement `fetchFromApi()` to return the same
`{ byVin: Map }` shape and nothing downstream changes.

### DealerVault → `DEALERVAULT_MODE=csv`

DealerVault pushes flat files to authorized vendors; there is no query API. Point
the authorization at a drop you control and save the deal files to
`data/dealervault/`. Required fields are documented at the top of
[`src/connectors/dealervault.js`](src/connectors/dealervault.js).

Minimum useful set: `VIN`, `Sale Date`, `Front Gross`, `Back Gross`, `Deal Type`.
Add `Inventory Date` to get true days-to-sell rather than an estimate.

Once real deal history is flowing, **recalibrate the targets** in
`src/config/thresholds.js` against our own trailing-12 actuals. The defaults are
industry benchmarks, not our measured performance.

## Two things worth fixing regardless

1. **Two GA4 properties are missing vehicle-level tracking.** The Pre-Owned site
   and the group site have not registered `item_id` as an event-scoped custom
   dimension, so their VDP traffic is not counted toward any VIN. Fix in GA4
   Admin › Custom definitions. The four rooftop properties are configured
   correctly. The dashboard shows this as a banner until it is resolved.

2. **The website feed marks stock art as real photographs.** Dealer.com sets
   `provider: "ACTUAL_PHOTO"` on OEM stock images and on a shared "photos coming
   soon" placeholder attached to ~100 VINs. The inventory connector corrects this
   before scoring; without the correction the merchandising score rewards cars
   with no pictures.

## How the numbers work

Every threshold, weight, and cutoff lives in
[`src/config/thresholds.js`](src/config/thresholds.js). Nothing is hidden in the
scoring code, so a manager who disagrees with a grade can argue with a number
instead of a black box.

**Inventory Health Score (0–100)** — weighted composite of turn (25%), age (25%),
gross (20%), demand alignment (20%), and merchandising (10%). Components with no
data are dropped and the remaining weights renormalized, so a missing vendor feed
costs you that component rather than tanking the score.

**Demand index** — one comparable number per segment, blending VDP views,
sales-form leads (×25), click-to-calls (×15), and SRP filter views (×0.6). Leads
and calls are weighted up because they are rare and high-intent; SRP filter views
are weighted down but never zeroed, because they are the *only* signal available
for a model we do not stock.

**Buy plan** — ranks every segment on demand-to-supply gap (35%), gross
performance (25%), turn speed (25%), and aging risk (15%). Target stocking depth
follows demand share against a days-supply-sized lot, so the plan scales with the
sales rate rather than with today's headcount.

**VIN diagnosis** — crosses age against attention:

| Age | Attention | Diagnosis | Fix |
|---|---|---|---|
| 45d+ | ≥ 1.0 | Priced wrong | Shoppers look and walk. Reprice. |
| 45d+ | < 0.5 | Invisible | Nobody is looking. Merchandising and exposure. |
| 21d+ | any | Fix photos first | No real photographs. Shoot before repricing. |
| 30d+ | < 0.75 | Losing steam | Refresh before it hits the 45-day line. |
| ≤30d | ≥ 1.5 | Hot unit | Hold gross. Do not discount. |

Separating "priced wrong" from "invisible" is the point. Both look like "aged
inventory" on a standard aging report, they need opposite fixes, and discounting
a car nobody has seen just donates gross.

Attention index normalizes views by **exposure** days (capped at the GA4 lookback
window), not full age, and compares against the median for the unit's own age
band at its own store — otherwise age gets counted twice and every aged unit
reads as invisible as a pure artifact of the window.

## Layout

```
src/
  config/      rooftops.js (the join table), thresholds.js (all tuning)
  connectors/  inventory-dealercom.js, ga4.js, vauto.js, dealervault.js, csv.js
  lib/         metrics.js, score.js, rng.js  (+ .test.js for the first two)
  pipeline/    build.js   ETL and compute; writes the dashboard payload
  ui/          App.jsx, views.jsx, ui.jsx, palette.js
```

See [DESIGN.md](DESIGN.md) for the visual system.
