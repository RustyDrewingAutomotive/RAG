// Targets, risk bands, and scoring weights.
//
// THIS IS THE TUNING FILE. Every judgement the platform makes traces back to a
// number in here, so a manager who disagrees with a grade can argue with the
// threshold instead of the black box.
//
// The defaults below are industry-standard used-car benchmarks, NOT Rusty
// Drewing's measured performance. Once DealerVault deal history is flowing,
// recalibrate `targets` against our own trailing-12 actuals — a store that
// really turns 14x should not be graded against a 10x target.

export const AGE_BANDS = [
  { key: 'fresh',      label: '0-15 days',  min: 0,  max: 15,       risk: 'none'     },
  { key: 'working',    label: '16-30 days', min: 16, max: 30,       risk: 'none'     },
  { key: 'watch',      label: '31-45 days', min: 31, max: 45,       risk: 'low'      },
  { key: 'pressure',   label: '46-60 days', min: 46, max: 60,       risk: 'medium'   },
  { key: 'aged',       label: '61-90 days', min: 61, max: 90,       risk: 'high'     },
  { key: 'distressed', label: '90+ days',   min: 91, max: Infinity, risk: 'critical' },
];

export const bandForAge = (days) =>
  AGE_BANDS.find((b) => days >= b.min && days <= b.max) || AGE_BANDS[AGE_BANDS.length - 1];

export const TARGETS = {
  // Days supply = units on hand / average daily retail sales.
  // 45 is the classic used-car number; below 30 you are starving the lot,
  // above 60 you are financing someone else's mistake.
  daysSupply: { ideal: 45, min: 30, max: 60 },

  // Annualized inventory turns. 10x means the average unit sells in ~36 days.
  turnRate: { ideal: 10, floor: 6 },

  // Share of units that should be under 45 days old at any moment.
  under45Share: 0.85,

  // Nothing should live past 60. This is the share we tolerate, not endorse.
  over60Share: 0.05,

  // Gross per retail unit, front + back. Recalibrate from DealerVault.
  totalGrossPerUnit: { ideal: 4000, floor: 2500 },

  // Annualized return on inventory investment: (gross/cost) x turns.
  // 40%+ is a healthy used-car operation.
  inventoryRoi: { ideal: 0.4, floor: 0.2 },

  // Merchandising: a VIN with no real photographs is invisible.
  realPhotoMin: 8,
};

// Weights for the composite Inventory Health Score (0-100). Must sum to 1.
// Demand alignment carries real weight on purpose: this platform exists to make
// the lot look like what the market is actually shopping for.
export const HEALTH_WEIGHTS = {
  turn: 0.25,
  age: 0.25,
  gross: 0.20,
  demandAlignment: 0.20,
  merchandising: 0.10,
};

// How the three web signals combine into one demand index per segment.
//
// A lead is worth far more than a page view, and a phone call more still — but
// they are rare, so without weighting they vanish into the view counts. These
// numbers say "one sales form submission carries the signal of 25 VDP views."
//
// SRP filter views are earlier-funnel and weighted below a VDP view, but they
// are the ONLY signal available for a model we do not stock. Zeroing them out
// would blind the buy plan to exactly the cars we should be chasing.
export const DEMAND_WEIGHTS = {
  vdpView: 1,
  lead: 25,
  call: 15,
  srpFilterView: 0.6,
};

// Weights for ranking a segment in the buy plan.
// `demandGap` = web demand share minus current inventory share. It is the
// single biggest input because it is the one signal vAuto cannot see.
export const BUY_PLAN_WEIGHTS = {
  demandGap: 0.35,
  grossPerformance: 0.25,
  turnSpeed: 0.25,
  agingRisk: 0.15,
};

// Score cutoffs that turn a 0-100 segment score into an instruction.
export const BUY_PLAN_ACTIONS = [
  { min: 70, action: 'BUY MORE',  tone: 'good',    note: 'Demand outruns supply and the money is good. Stock deeper.' },
  { min: 50, action: 'MAINTAIN',  tone: 'neutral', note: 'Balanced. Replace what sells, do not chase.' },
  { min: 30, action: 'SLOW DOWN', tone: 'warn',    note: 'Supply is ahead of demand or gross is thin. Buy selectively.' },
  { min: 0,  action: 'STOP',      tone: 'bad',     note: 'Overstocked, slow, or unprofitable. Stop acquiring; retail what is here.' },
];

export const actionForScore = (score) =>
  BUY_PLAN_ACTIONS.find((a) => score >= a.min) || BUY_PLAN_ACTIONS[BUY_PLAN_ACTIONS.length - 1];

// VIN-level diagnosis. Applied in order; first match wins.
//
// The logic that matters: age alone tells you a unit is stuck, but not why.
// Crossing age with VDP attention separates a PRICING problem (shoppers look and
// walk) from an EXPOSURE problem (nobody looks at all). Those need opposite fixes,
// and discounting an invisible car just donates gross.
export const VIN_DIAGNOSES = [
  {
    key: 'fix-photos',
    label: 'Fix photos first',
    severity: 'high',
    test: (v) => v.ageDays >= 21 && v.realPhotoCount < TARGETS.realPhotoMin,
    action: 'No real photographs after three weeks. Shoot it before touching price.',
  },
  {
    key: 'priced-wrong',
    label: 'Priced wrong',
    severity: 'critical',
    test: (v) => v.ageDays >= 45 && v.attentionIndex >= 1.0,
    action: 'Shoppers are looking and not buying. This is a price objection — reprice to market.',
  },
  {
    key: 'invisible',
    label: 'Invisible',
    severity: 'critical',
    test: (v) => v.ageDays >= 45 && v.attentionIndex < 0.5,
    action: 'Almost nobody is viewing it. Merchandising and exposure problem, not a price problem.',
  },
  {
    key: 'losing-steam',
    label: 'Losing steam',
    severity: 'medium',
    test: (v) => v.ageDays >= 30 && v.attentionIndex < 0.75,
    action: 'Attention is fading before the 45-day line. Refresh photos, copy, and placement now.',
  },
  {
    key: 'hot',
    label: 'Hot unit',
    severity: 'none',
    test: (v) => v.ageDays <= 30 && v.attentionIndex >= 1.5,
    action: 'Well above segment attention. Hold gross — do not discount this one.',
  },
  {
    key: 'on-track',
    label: 'On track',
    severity: 'none',
    test: () => true,
    action: 'Normal for its age and segment. No action.',
  },
];

export const diagnose = (v) => VIN_DIAGNOSES.find((d) => d.test(v));

// Segment definition. Price bands are deliberately coarse — finer bands make
// every segment an n-of-1 and the sell-through math stops meaning anything.
export const PRICE_BANDS = [
  { key: 'u10',   label: 'Under $10k',  min: 0,      max: 9999    },
  { key: '10-20', label: '$10k-$20k',   min: 10000,  max: 19999   },
  { key: '20-30', label: '$20k-$30k',   min: 20000,  max: 29999   },
  { key: '30-40', label: '$30k-$40k',   min: 30000,  max: 39999   },
  { key: '40-55', label: '$40k-$55k',   min: 40000,  max: 54999   },
  { key: '55p',   label: '$55k+',       min: 55000,  max: Infinity },
];

export const bandForPrice = (price) =>
  price == null ? null : PRICE_BANDS.find((b) => price >= b.min && price <= b.max) || null;
