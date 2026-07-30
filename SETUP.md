# Setup

Getting this running takes about 30 minutes, most of it spent in Google Cloud
getting a token. You do not need to be a developer, but you will be pasting
things into a terminal and a text editor.

At any point you can run `npm run doctor` and it will tell you exactly what is
still missing and how to fix it. Use it often — it is the fastest way through
this.

**Will this work for my store?** You need two things:

1. Your websites run on **Dealer.com**. (Other platforms need a new inventory
   connector — see the end of this guide. Everything else still applies.)
2. Your sites emit **ASC events** to GA4. Most modern dealer website platforms
   do; step 4 checks it in about ten seconds.

vAuto and DealerVault are optional. Without them you still get inventory health,
aging, demand analysis, and the full buy plan — you just do not get real gross
or ROI.

---

## 1. Install

You need [Node.js](https://nodejs.org) 20 or newer. Check with `node --version`.

```bash
git clone https://github.com/RustyDrewingAutomotive/RAG.git
cd RAG
npm install
```

---

## 2. Get GA4 API credentials

This is the longest step. You are creating an OAuth client and a refresh token
so the tool can read your own analytics.

**a. Create a Google Cloud project**

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create
   a project (any name).
2. Under **APIs & Services → Library**, search for **Google Analytics Data API**
   and enable it.

**b. Create an OAuth client**

1. **APIs & Services → OAuth consent screen**. Choose **Internal** if your
   dealership uses Google Workspace, otherwise **External** and add yourself as
   a test user.
2. **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
3. Application type: **Desktop app**. Name it anything.
4. Copy the **Client ID** and **Client secret**.

**c. Get a refresh token**

Easiest path is the OAuth Playground:

1. Go to
   [developers.google.com/oauthplayground](https://developers.google.com/oauthplayground).
2. Click the gear icon (top right) → check **Use your own OAuth credentials** →
   paste your Client ID and Client secret.
3. In the left-hand list, scroll to **Google Analytics Data API v1** and select
   `https://www.googleapis.com/auth/analytics.readonly`.
4. Click **Authorize APIs** and sign in with the Google account that has access
   to your GA4 properties.
5. Click **Exchange authorization code for tokens**.
6. Copy the **Refresh token**.

> If you get `invalid_grant` later, the refresh token was issued by a different
> OAuth client than the ID/secret in your `.env`. Redo step c with the gear icon
> checkbox ticked.

**d. Save them**

```bash
cp .env.example .env
```

Open `.env` and fill in:

```
GOOGLE_ADS_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_ADS_CLIENT_SECRET=your-client-secret
GOOGLE_GA4_REFRESH_TOKEN=your-refresh-token
```

(The variable names say `ADS` because they are the same credentials you would
use for the Google Ads API — the OAuth client does not care.)

---

## 3. Find your GA4 property IDs

For each rooftop, open GA4 → **Admin** → **Property Settings**. The **Property
ID** is a 9-digit number in the top right, like `312345678`.

**Use the numeric ID, not the `G-XXXXXXX` measurement ID.** They are different
things and this is the most common setup mistake.

If your group has a **rollup property** that aggregates all rooftops, do not add
it as a rooftop — it double-counts every session. There is a slot for it in the
config that is deliberately never queried.

---

## 4. Create your dealer config

```bash
cp dealer.config.example.json dealer.config.json
```

This file is gitignored — your details never get committed.

Fill in the group name and one entry per rooftop. The one value you cannot guess
is `dealercomAccount`, so let the tool find it:

```bash
npm run doctor
```

Under **4. Inventory feed** it prints every account slug the live feed returns:

```
        Account slugs in this sample (use these as dealercomAccount):
            71  exampletoyotaspringfield        configured
            20  examplechevroletspringfield     NOT in your config
```

Copy those strings into `dealercomAccount` for each rooftop. For
`inventory.origin` and `inventory.siteId`, use any one of your Dealer.com sites
— a single sweep from one origin returns every rooftop your group syndicates.

Run `npm run doctor` again until section 4 shows every store as `configured`.

### Does your site emit ASC events?

Section 3 of the doctor answers this:

- **"vehicle-level tracking working"** — you are set.
- **`item_id` is not registered** — the events are firing but GA4 is not
  recording the parameter. Fix in GA4 **Admin → Custom definitions → Create
  custom dimension**, scope **Event**, parameter name **`item_id`**. Data starts
  appearing within about 24 hours and is **not retroactive**, so do this first.
- **"no VIN-level views found"** — the dimension exists but is empty, which
  means the site is not emitting `asc_item_pageview`. Ask your website vendor
  whether ASC event tracking is enabled.

Without `item_id` you still get model-level demand and the full buy plan. What
you lose is the per-VIN diagnosis — the part that separates a car that is
*priced wrong* from one that is *invisible*.

---

## 5. Run it

```bash
npm run build:data
npm run dev
```

Open http://localhost:5180.

`build:data` pulls fresh inventory and demand each time. Run it once a morning;
a good habit is a scheduled task that runs it before the sales meeting.

Useful flags:

```bash
npm run build:data -- --days 60        # widen the demand window (default 30)
npm run build:data -- --deal-days 180  # widen the sales window (default 90)
npm run build:data -- --offline        # reuse cached inventory, skip the sweep
```

---

## 6. Connect real profit data (optional but recommended)

Until you do this, **gross, ROI, turn, and days-to-sell are modeled**, not real.
The dashboard labels them, on every affected number and in a banner. Everything
else — age, demand, merchandising, and every VIN diagnosis — is real from day
one.

### vAuto

Create a scheduled inventory report and save the export to `data/vauto/`. Then
set `VAUTO_MODE=csv` in `.env`.

Minimum columns: `VIN`, `Cost`, `Recon`, `Source`, `Inventory Date`.
Also useful: `Price to Market %`, `Cost to Market %`, `Market Days Supply`.

Header names are matched loosely, so the default column titles from a standard
export usually work unchanged. Full alias list is at the top of
[`src/connectors/vauto.js`](src/connectors/vauto.js).

### DealerVault

DealerVault pushes flat files to authorized vendors — there is no query API, so
do not go looking for one. Point the authorization at a drop you control, save
the deal files to `data/dealervault/`, and set `DEALERVAULT_MODE=csv`.

Minimum columns: `VIN`, `Sale Date`, `Front Gross`, `Back Gross`, `Deal Type`.
Add `Inventory Date` for true days-to-sell.

### Then recalibrate

The targets in [`src/config/thresholds.js`](src/config/thresholds.js) ship as
industry benchmarks — a 45-day supply, 10 turns, $4,000 total gross. Once you
have real history, change them to **your** trailing-12 actuals. A store that
genuinely turns 14x should not be graded against a 10x target.

Every threshold, weight, and scoring cutoff lives in that one file, on purpose.
When a manager argues with a grade, you want them arguing with a number they can
see rather than a black box.

---

## Troubleshooting

**`No dealer.config.json found`** — you skipped step 4, or you are running from
the wrong directory. Run commands from the repo root.

**`invalid_grant` from Google** — the refresh token does not match the client
ID/secret. Redo step 2c with **Use your own OAuth credentials** ticked.

**`access denied` on a property** — the Google account you authorized needs at
least Viewer on that GA4 property. Check GA4 → Admin → Property Access
Management.

**Feed returns no vehicles** — `inventory.siteId` is wrong. It is the account
slug (like `exampletoyotaspringfield`), not the domain.

**A rooftop shows 0 used units** — its `dealercomAccount` does not match what
the feed returns. Run `npm run doctor` and compare against section 4.

**Dashboard says "Could not load data"** — you have not run `npm run build:data`
yet, or it failed. Run it and read the output.

**Numbers look wrong after connecting vAuto/DealerVault** — check the doctor's
section 5 confirms it is reading your CSVs, and that the VIN column is really
VINs. Everything joins on VIN.

---

## Using a different website platform

The inventory connector is the only Dealer.com-specific piece. To support
another platform, write a module that exports:

```js
export async function fetchInventory() {
  return { vehicles, sourceTotal, fetchedAt };
}
```

Each vehicle needs at minimum: `vin`, `rooftopId`, `condition`
(`new` | `used` | `certified`), `make`, `model`, `price`, `inventoryDate`
(`YYYY-MM-DD`), and `realPhotoCount`. See
[`src/connectors/inventory-dealercom.js`](src/connectors/inventory-dealercom.js)
for the full shape, then swap the import in
[`src/pipeline/build.js`](src/pipeline/build.js).

The GA4 side is platform-independent — ASC is an industry standard, not a
Dealer.com feature.
