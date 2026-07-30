// Design tokens for data visualization.
//
// Single source of truth for every non-brand color the dashboard draws. The
// brand palette (Lato, true red #CC1F2D) belongs to marketing surfaces; a
// scorecard needs a semantic status ramp that red would fight with, so status
// and age get their own documented scales here rather than ad-hoc hexes at each
// call site.

/** Status ramp — used by the score ring, component bars, and grades. */
export const STATUS = {
  good: '#0F7B4F',
  warn: '#B87503',
  bad: '#C0392B',
  none: '#CBD5E1',
};

/** Score-to-color, matching the grade cutoffs in config/thresholds.js. */
export const statusFor = (score) =>
  score == null ? STATUS.none : score >= 70 ? STATUS.good : score >= 55 ? STATUS.warn : STATUS.bad;

/**
 * Age ramp — a six-step sequential scale from healthy green to distressed red.
 *
 * Ordered and perceptually monotonic on purpose: age is an ordinal variable, so
 * a categorical palette would imply the bands are unrelated categories when the
 * whole point is that they get worse left to right.
 */
export const AGE_RAMP = [
  { key: 'fresh',      label: '0-15',  color: '#0F7B4F' },
  { key: 'working',    label: '16-30', color: '#3E9E6E' },
  { key: 'watch',      label: '31-45', color: '#9BBF4B' },
  { key: 'pressure',   label: '46-60', color: '#E0A93B' },
  { key: 'aged',       label: '61-90', color: '#D9743A' },
  { key: 'distressed', label: '90+',   color: '#C0392B' },
];
