# Used Car Intelligence

Inventory health scoring, a demand-driven buy plan, and VIN-level diagnostics for
multi-rooftop dealer groups. Open source and self-hosted — your data stays yours.

**What it does that an inventory tool cannot:** it joins your **website demand**
to your inventory and sales, so the buy plan is driven by what shoppers actually
look at — including models you do not stock at all. A car you never bought has no
VDP, no impressions, and no market-days-supply row, so it is invisible to any
system that only reads what you already own. This one sees it, because shoppers
filter for it on your own SRP.

**→ [SETUP.md](SETUP.md) — start here.** About 30 minutes.

```bash
npm install
cp dealer.config.example.json dealer.config.json   # your rooftops
cp .env.example .env                               # your GA4 credentials
npm run doctor                                     # checks everything, tells you what is missing
npm run build:data
npm run dev                                        # http://localhost:5180
```

Nothing about your dealership lives in this repo. Credentials go in `.env`,
rooftops in `dealer.config.json`, and both are gitignored.

**Want to see it before setting anything up?** A ready-made demo lives at
[`demo/used-car-intelligence-demo.html`](demo/used-car-intelligence-demo.html) —
one self-contained file, open it in any browser, no server needed. It runs the
real scoring engine against a fictional three-rooftop group, and every page
says so. Regenerate it with:

```bash
npm install
npm run demo        # = build:demo (synthetic feeds) + build + export:html
```

`npm run export:html --data data/latest.json --out lot.html` does the same
single-file export for your own live data, if you need to hand a snapshot to
someone without access.

## Requirements

| | |
|---|---|
| **Websites** | Dealer.com (other platforms need one new connector — see SETUP.md) |
| **Analytics** | GA4 with ASC event tracking. `npm run doctor` verifies this. |
| **Node** | 20 or newer |
| **vAuto** | Optional. Adds cost, buy channel, and market position. |
| **DealerVault** | Optional. Adds real gross and sales velocity. |

Without vAuto and DealerVault you still get inventory health, aging risk, demand
analysis, the full buy plan, and every VIN diagnosis. What you lose is real gross
and ROI — those run modeled, and are labeled as such on every number plus a
banner, because the worst failure mode here is a manager acting on a synthetic
gross figure.

## The four views

**Scorecard** — one 0–100 health score per rooftop, with its five components
exposed. An `62` that is "good gross, terrible aging" needs a different
conversation than an `62` that is "great aging, no gross".

**Buy Plan** — every make/model segment ranked on whether you should be
acquiring. Includes segments with demand and *zero* inventory, which are the most
actionable rows in the tool.

**Aging & Risk** — where capital is trapped, by age band, price band, and
acquisition channel.

**VIN Intelligence** — today's unit-level work list, with a diagnosis per car.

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
for a model you do not stock.

**Buy plan** — ranks each segment on demand-to-supply gap (35%), gross
performance (25%), turn speed (25%), and aging risk (15%). Target stocking depth
follows demand share against a days-supply-sized lot, so the plan scales with
your sales rate rather than with today's headcount. Segments with a losing gross
history are excluded from the buy list — chasing demand into a money-loser is the
most expensive mistake this tool could encourage.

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

## Two data traps this handles

**GA4's `item_id` is the VIN, lowercased.** That single fact is what makes
vehicle-level attribution possible. It arrives lowercase and needs uppercasing to
join; makes and models arrive lowercase and sometimes run together
(`grandhighlanderhybrid`), so segment keys strip non-alphanumerics.

**Dealer.com marks stock art as real photographs.** It sets
`provider: "ACTUAL_PHOTO"` on OEM stock images and on a shared "photos coming
soon" placeholder that can be attached to a hundred VINs at once. The inventory
connector corrects this before scoring; uncorrected, the merchandising score
rewards cars that have no pictures.

## Layout

```
dealer.config.json     your rooftops and GA4 property IDs (gitignored)
.env                   your credentials (gitignored)

src/
  config/     load.js (validation), rooftops.js (the join table),
              thresholds.js (every tunable number)
  connectors/ inventory-dealercom.js, ga4.js, vauto.js, dealervault.js, csv.js,
              demo.js (fictional feeds for `npm run demo`)
  lib/        metrics.js, score.js, rng.js  (+ .test.js for the first two)
  pipeline/   build.js (ETL and compute), doctor.js (setup checker),
              export-html.js (single-file dashboard export)
  ui/         App.jsx, views.jsx, ui.jsx, palette.js
```

`npm test` runs 29 unit tests over the metrics and scoring math.

See [DESIGN.md](DESIGN.md) for the visual system.

## License

MIT — see [LICENSE](LICENSE). Use it, fork it, sell cars with it.
