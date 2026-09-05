import { useEffect, useMemo, useState } from 'react';
import { Card, Stat, ScoreRing, ComponentBar, AgeBar, Badge, Table, Empty, fmt } from './ui.jsx';
import { ScorecardView, BuyPlanView, AgingView, VinView } from './views.jsx';

const TABS = [
  { id: 'scorecard', label: 'Scorecard', hint: 'Daily — is the department healthy?' },
  { id: 'buyplan', label: 'Buy Plan', hint: 'Weekly — what should we be looking for?' },
  { id: 'aging', label: 'Aging & Risk', hint: 'Where the money is trapped' },
  { id: 'vins', label: 'VIN Intelligence', hint: 'Today’s unit-level work list' },
];

export default function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('scorecard');
  const [scope, setScope] = useState('group');

  useEffect(() => {
    // The single-file export (src/pipeline/export-html.js) embeds the payload
    // so the page works from a file:// URL with nothing to fetch.
    if (window.__UCI_DATA__) {
      setData(window.__UCI_DATA__);
      return;
    }
    fetch('/data.json')
      .then((r) => {
        if (!r.ok) throw new Error(`data.json returned ${r.status}`);
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);

  // Branding travels in the payload rather than being compiled in, so the same
  // build serves any dealer group. See dealer.config.json > group.
  useEffect(() => {
    const b = data?.branding;
    if (!b) return;

    document.title = `Used Car Intelligence — ${b.name}`;

    const root = document.documentElement.style;
    if (b.brandColor) {
      root.setProperty('--brand-color', b.brandColor);
      root.setProperty('--brand-color-dark', darken(b.brandColor, 0.18));
    }
    if (b.font) {
      root.setProperty('--brand-font', `'${b.font}', system-ui, sans-serif`);
      // One stylesheet link, reused across reloads so we do not stack copies.
      const id = 'brand-font';
      const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(
        b.font
      ).replace(/%20/g, '+')}:wght@400;700;900&display=swap`;
      let link = document.getElementById(id);
      if (!link) {
        link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        document.head.appendChild(link);
      }
      if (link.href !== href) link.href = href;
    }
  }, [data?.branding]);

  // The group roll-up and a rooftop expose the same shape, so every view can be
  // written once and pointed at whichever the user selected.
  const active = useMemo(() => {
    if (!data) return null;
    if (scope === 'group') {
      return {
        id: 'group',
        name: data.branding?.name || 'All rooftops',
        health: data.group.health,
        buyPlan: data.group.buyPlan,
        acquisitionTargets: data.group.acquisitionTargets,
        targetUnitTotal: data.group.targetUnitTotal,
        units: data.rooftops.flatMap((r) => r.units.map((u) => ({ ...u, store: r.shortName }))),
        diagnoses: mergeDiagnoses(data.rooftops),
        unmetMakeDemand: mergeMakeDemand(data.rooftops),
        searchTerms: mergeSearchTerms(data.rooftops),
      };
    }
    const r = data.rooftops.find((x) => x.id === scope);
    return r ? { ...r, units: r.units.map((u) => ({ ...u, store: r.shortName })) } : null;
  }, [data, scope]);

  if (error) {
    return (
      <Shell>
        <Card className="mx-auto mt-16 max-w-xl">
          <div className="p-6">
            <h2 className="text-lg font-black text-bad">Could not load data</h2>
            <p className="mt-2 text-sm text-slate-600">{error}</p>
            <p className="mt-4 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">
              npm run build:data
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Run the pipeline to generate <code>public/data.json</code>, then reload.
            </p>
          </div>
        </Card>
      </Shell>
    );
  }

  if (!data || !active) {
    return (
      <Shell>
        <div className="mt-24 text-center text-sm text-slate-400">Loading…</div>
      </Shell>
    );
  }

  return (
    <Shell>
      <Header data={data} scope={scope} setScope={setScope} />
      {data.demo?.active ? (
        <DemoBanner demo={data.demo} />
      ) : (
        data.modeledWarning.active && <ModeledBanner warning={data.modeledWarning} sources={data.sources} />
      )}
      <ConfigGaps gaps={data.sources.demand.configGaps} />

      <nav className="mt-5 flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            title={t.hint}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-bold transition-colors ${
              tab === t.id
                ? 'border-brand-red text-brand-red'
                : 'border-transparent text-slate-500 hover:text-brand-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <p className="mt-2 text-xs text-slate-500">{TABS.find((t) => t.id === tab).hint}</p>

      <div className="mt-4 pb-16">
        {tab === 'scorecard' && <ScorecardView data={data} active={active} scope={scope} setScope={setScope} />}
        {tab === 'buyplan' && <BuyPlanView active={active} data={data} />}
        {tab === 'aging' && <AgingView active={active} data={data} scope={scope} />}
        {tab === 'vins' && <VinView active={active} />}
      </div>
    </Shell>
  );
}

function Shell({ children }) {
  return <div className="mx-auto max-w-[1400px] px-5 py-6">{children}</div>;
}

/** Darken a hex color toward black, for the brand hover state. */
function darken(hex, amount) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => Math.max(0, Math.round(c * (1 - amount))))
    .map((c) => c.toString(16).padStart(2, '0'));
  return `#${ch.join('')}`;
}

function Header({ data, scope, setScope }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-brand-red pb-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight text-brand-ink">
          Used Car Intelligence
          {data.demo?.active && <Badge tone="warn">DEMO</Badge>}
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">
          {data.branding?.name} · generated {fmt.date(data.generatedAt)}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-brand-ink"
        >
          <option value="group">All rooftops</option>
          {data.rooftops.map((r) => (
            <option key={r.id} value={r.id}>{r.shortName}</option>
          ))}
        </select>
        <span className="text-xs text-slate-500">
          demand {data.windows.demandDays}d · deals {data.windows.dealDays}d
        </span>
      </div>
    </header>
  );
}

/**
 * Modeled-data banner. Deliberately loud and un-dismissable: the single worst
 * failure mode for this tool is a manager acting on a synthetic gross number.
 */
function ModeledBanner({ warning, sources }) {
  return (
    <div className="mt-4 rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <Badge tone="warn">MODELED DATA</Badge>
        <span className="text-sm font-bold text-amber-900">{warning.message}</span>
      </div>
      <p className="mt-1.5 text-xs text-amber-800">
        Affected: <strong>{warning.fields.join(' · ')}</strong>. Live and trustworthy right now:
        inventory ({sources.inventory.units} units, Dealer.com feed) and website demand
        ({sources.demand.vinsWithTraffic} VINs, GA4). Age, aging risk, demand, merchandising, and
        every VIN diagnosis are computed from real data.
      </p>
    </div>
  );
}

/**
 * Demo banner. Replaces the modeled-data banner when the whole payload is
 * synthetic — there is no "live and trustworthy" half to point at.
 */
function DemoBanner({ demo }) {
  return (
    <div className="mt-4 rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <Badge tone="warn">DEMO DATA</Badge>
        <span className="text-sm font-bold text-amber-900">{demo.message}</span>
      </div>
      <p className="mt-1.5 text-xs text-amber-800">
        The scoring, buy plan, and VIN diagnoses are the real engine running on invented inputs. Point it at
        a live Dealer.com feed and GA4 property and the same views fill with your own lot.
      </p>
    </div>
  );
}

function ConfigGaps({ gaps }) {
  if (!gaps?.length) return null;
  return (
    <div className="mt-3 rounded-lg border border-slate-300 bg-white px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <Badge tone="neutral">TRACKING GAP</Badge>
        <span className="text-sm font-bold text-slate-700">
          {gaps.length} GA4 {gaps.length === 1 ? 'property is' : 'properties are'} missing vehicle-level tracking
        </span>
      </div>
      <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
        {gaps.map((g) => (
          <li key={g.id}>
            <strong>{g.name}</strong> — register event-scoped custom dimension{' '}
            <code className="rounded bg-slate-100 px-1">{g.dimension.replace('customEvent:', '')}</code>{' '}
            in GA4 Admin › Custom definitions. Until then its VDP traffic is not counted.
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- roll-up helpers for the "All rooftops" scope ---------------------------

function mergeDiagnoses(rooftops) {
  const out = new Map();
  for (const r of rooftops) {
    for (const d of r.diagnoses) {
      if (!out.has(d.key)) out.set(d.key, { ...d, count: 0, units: [] });
      const rec = out.get(d.key);
      rec.count += d.count;
      rec.units.push(...d.units);
    }
  }
  const order = ['critical', 'high', 'medium', 'none'];
  return [...out.values()].sort(
    (a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || b.count - a.count
  );
}

function mergeMakeDemand(rooftops) {
  const out = new Map();
  for (const r of rooftops) {
    for (const m of r.unmetMakeDemand) {
      if (!out.has(m.make)) out.set(m.make, { make: m.make, views: 0, unitsInStock: 0 });
      const rec = out.get(m.make);
      rec.views += m.views;
      rec.unitsInStock += m.unitsInStock;
    }
  }
  return [...out.values()].sort((a, b) => b.views - a.views).slice(0, 20);
}

function mergeSearchTerms(rooftops) {
  const out = new Map();
  for (const r of rooftops) {
    for (const t of r.searchTerms) {
      const key = t.term.toLowerCase().trim();
      out.set(key, (out.get(key) || 0) + t.count);
    }
  }
  return [...out.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);
}
