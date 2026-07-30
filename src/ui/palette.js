// Design tokens for data visualization.
//
// Single source of truth for every non-brand color the dashboard draws.
//
// The brand color is configurable per dealer (see dealer.config.json) and is
// applied through CSS variables. These ramps are deliberately NOT derived from
// it: a scorecard needs green-to-red to mean healthy-to-critical, and that
// meaning has to survive a dealer whose brand color is itself red.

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
