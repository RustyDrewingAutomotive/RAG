// Shared presentational primitives. Colors come from the documented tokens in
// palette.js — see DESIGN.md. No literal hexes in this file.

import { STATUS, statusFor, AGE_RAMP } from './palette.js';

export const fmt = {
  int: (n) => (n == null ? '—' : Math.round(n).toLocaleString()),
  money: (n) => (n == null ? '—' : `$${Math.round(n).toLocaleString()}`),
  money0: (n) => (n == null ? '—' : `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString()}`),
  pct: (n, places = 0) => (n == null ? '—' : `${(n * 100).toFixed(places)}%`),
  num: (n, places = 1) => (n == null ? '—' : n.toFixed(places)),
  days: (n) => (n == null ? '—' : `${Math.round(n)}d`),
  date: (iso) =>
    !iso ? '—' : new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
};

export const toneClass = {
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  neutral: 'text-slate-500',
};

const toneBg = {
  good: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  bad: 'bg-red-50 text-red-800 border-red-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function Badge({ tone = 'neutral', children, className = '' }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-bold ${toneBg[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Card({ title, subtitle, right, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-4 py-3">
          <div>
            {title && <h2 className="text-sm font-bold text-brand-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, detail, tone = 'neutral' }) {
  return (
    <div className="px-4 py-3">
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-black tnum ${toneClass[tone]}`}>{value}</div>
      {detail && <div className="mt-0.5 text-xs text-slate-500">{detail}</div>}
    </div>
  );
}

/**
 * The headline score. A ring rather than a bar because it is the one number a
 * manager should be able to read from across the room.
 */
export function ScoreRing({ score, grade, size = 128 }) {
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score ?? 0)) / 100;
  const stroke = statusFor(score);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E2E8F0" strokeWidth="10" />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={stroke} strokeWidth="10"
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-3xl font-black tnum leading-none" style={{ color: stroke }}>
          {score == null ? '—' : Math.round(score)}
        </div>
        <div className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-500">{grade?.label}</div>
      </div>
    </div>
  );
}

/** Horizontal 0-100 component bar used inside the scorecard. */
export function ComponentBar({ label, score, display, detail }) {
  const color = statusFor(score);
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-bold text-brand-ink">{label}</span>
        <span className="text-sm font-black tnum" style={{ color }}>
          {score == null ? '—' : Math.round(score)}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full" style={{ width: `${score ?? 0}%`, background: color }} />
      </div>
      <div className="mt-1 flex justify-between gap-3 text-xs text-slate-500">
        <span>{display}</span>
        <span className="text-right">{detail}</span>
      </div>
    </div>
  );
}

/** Stacked bar showing the age-band mix. Red mass on the right is the problem. */
export function AgeBar({ bands, total }) {
  const spec = AGE_RAMP;
  const sum = spec.reduce((a, s) => a + (bands[s.key] || 0), 0) || 1;
  return (
    <div>
      <div className="flex h-6 w-full overflow-hidden rounded">
        {spec.map((s) => {
          const n = bands[s.key] || 0;
          if (!n) return null;
          return (
            <div
              key={s.key}
              title={`${s.label} days: ${n} units`}
              style={{ width: `${(n / sum) * 100}%`, background: s.color }}
              className="flex items-center justify-center text-xs font-bold text-white"
            >
              {n / sum > 0.07 ? n : ''}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {spec.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
            {s.label}d
            <span className="font-bold tnum">{bands[s.key] || 0}</span>
          </span>
        ))}
        <span className="text-xs text-slate-400">of {total} used units</span>
      </div>
    </div>
  );
}

export function Table({ head, children, className = '' }) {
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className="w-full min-w-[640px] border-collapse">
        <thead className="bg-slate-50">
          <tr>{head.map((h) => (
            <th key={h.key ?? h.label} className={`th ${h.align === 'right' ? 'text-right' : ''}`} title={h.title}>
              {h.label}
            </th>
          ))}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="px-4 py-10 text-center text-sm text-slate-400">{children}</div>;
}
