import { useMemo, useState } from 'react';
import { Card, Stat, ScoreRing, ComponentBar, AgeBar, Badge, Table, Empty, fmt } from './ui.jsx';
import { AGE_RAMP } from './palette.js';

const actionTone = { 'BUY MORE': 'good', MAINTAIN: 'neutral', 'SLOW DOWN': 'warn', STOP: 'bad' };
const sevTone = { critical: 'bad', high: 'warn', medium: 'warn', none: 'neutral' };

// DESIGN.md: modeled figures are labeled at the point of display, not only by
// the page banner. Someone screenshotting a single stat card must still see it.
const MODELED = ' · modeled';
const mark = (isModeled, detail) => (isModeled ? `${detail}${MODELED}` : detail);

// ---------------------------------------------------------------------------
// 1. Scorecard
// ---------------------------------------------------------------------------

export function ScorecardView({ data, active, scope, setScope }) {
  const h = active.health;
  const s = h.stats;
  const dealsModeled = data.sources.deals.modeled;
  const costModeled = data.sources.cost.modeled;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <div className="flex items-center gap-5 p-5">
            <ScoreRing score={h.score} grade={h.grade} />
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Inventory Health
              </div>
              <div className="mt-1 truncate text-lg font-black text-brand-ink">{active.name}</div>
              <div className="mt-2 text-sm text-slate-600">
                {s.usedUnits} used units · target {active.targetUnitTotal}
              </div>
              <div className="mt-0.5 text-sm text-slate-600">
                {s.daysSupply == null ? 'No sales data' : `${s.daysSupply} days supply`}
              </div>
            </div>
          </div>
        </Card>

        <Card title="Score components" subtitle="Weights and targets live in src/config/thresholds.js" className="lg:col-span-2">
          <div className="grid gap-x-6 sm:grid-cols-2">
            {Object.entries(h.components).map(([key, c]) => (
              <ComponentBar key={key} label={c.label} score={c.score} display={c.display} detail={c.detail} />
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><Stat label="Turn rate" value={s.turnRate == null ? '—' : `${fmt.num(s.turnRate)}x`} detail={mark(dealsModeled, 'Annualized, used retail')} tone={s.turnRate >= 8 ? 'good' : s.turnRate ? 'warn' : 'neutral'} /></Card>
        <Card><Stat label="Avg days to sell" value={fmt.days(s.avgDaysToSell)} detail={mark(dealsModeled, `${s.retailUnitsSold} retail units in window`)} /></Card>
        <Card><Stat label="Avg total gross" value={fmt.money(s.gross.avgTotal)} detail={s.gross.avgFront == null ? '—' : mark(dealsModeled, `${fmt.money(s.gross.avgFront)} front · ${fmt.money(s.gross.avgBack)} back`)} /></Card>
        <Card><Stat label="Inventory ROI" value={s.inventoryRoi == null ? '—' : fmt.pct(s.inventoryRoi)} detail={mark(dealsModeled || costModeled, 'Annualized return on stock')} tone={s.inventoryRoi >= 0.4 ? 'good' : s.inventoryRoi ? 'warn' : 'neutral'} /></Card>
      </div>

      <Card title="Age mix" subtitle="Every unit past 60 days is gross you have already lost — you just have not booked it yet.">
        <div className="p-4">
          <AgeBar bands={s.age.bands} total={s.age.total} />
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <MiniStat label="Under 45 days" value={fmt.pct(s.age.under45Share)} target="target 85%" ok={s.age.under45Share >= 0.85} />
            <MiniStat label="Over 60 days" value={fmt.pct(s.age.over60Share)} target="target under 5%" ok={s.age.over60Share <= 0.05} />
            <MiniStat label="Average age" value={fmt.days(s.age.avgAge)} target={`median ${fmt.days(s.age.medianAge)}`} ok={s.age.avgAge <= 45} />
          </div>
        </div>
      </Card>

      {scope === 'group' && (
        <Card title="Rooftop comparison" subtitle="Click a store to scope every view to it">
          <Table head={[
            { label: 'Rooftop' }, { label: 'Score', align: 'right' }, { label: 'Used units', align: 'right' },
            { label: 'Days supply', align: 'right' }, { label: 'Turn', align: 'right' },
            { label: 'Over 60d', align: 'right' }, { label: 'Avg gross', align: 'right' },
            { label: 'Demand fit', align: 'right' }, { label: 'Photos', align: 'right' },
          ]}>
            {data.rooftops.map((r) => {
              const rs = r.health.stats;
              return (
                <tr key={r.id} className="row cursor-pointer" onClick={() => setScope(r.id)}>
                  <td className="td font-bold text-brand-ink">{r.shortName}</td>
                  <td className="td text-right"><Badge tone={r.health.grade.tone}>{r.health.score ?? '—'}</Badge></td>
                  <td className="td text-right">{rs.usedUnits}</td>
                  <td className="td text-right">{rs.daysSupply ?? '—'}</td>
                  <td className="td text-right">{rs.turnRate == null ? '—' : `${fmt.num(rs.turnRate)}x`}</td>
                  <td className="td text-right">
                    <span className={rs.age.over60Share > 0.15 ? 'font-bold text-bad' : ''}>
                      {rs.age.bands.aged + rs.age.bands.distressed} ({fmt.pct(rs.age.over60Share)})
                    </span>
                  </td>
                  <td className="td text-right">{fmt.money(rs.gross.avgTotal)}</td>
                  <td className="td text-right">{fmt.pct(rs.alignment)}</td>
                  <td className="td text-right">{fmt.pct(rs.merchandising)}</td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}
    </div>
  );
}

function MiniStat({ label, value, target, ok }) {
  return (
    <div className="rounded border border-slate-200 px-3 py-2">
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 text-xl font-black tnum ${ok ? 'text-good' : 'text-bad'}`}>{value}</div>
      <div className="text-xs text-slate-500">{target}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Buy plan
// ---------------------------------------------------------------------------

export function BuyPlanView({ active, data }) {
  const [filter, setFilter] = useState('targets');
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    let r = filter === 'targets' ? active.acquisitionTargets : active.buyPlan;
    if (filter === 'stop') r = active.buyPlan.filter((x) => x.action === 'STOP' || x.action === 'SLOW DOWN');
    if (filter === 'unstocked') r = active.buyPlan.filter((x) => x.isUnstockedOpportunity);
    if (query.trim()) {
      const q = query.toLowerCase();
      r = r.filter((x) => `${x.make} ${x.model}`.toLowerCase().includes(q));
    }
    return r;
  }, [active, filter, query]);

  const filters = [
    { id: 'targets', label: `Buy targets (${active.acquisitionTargets.length})` },
    { id: 'unstocked', label: `Not stocked (${active.buyPlan.filter((x) => x.isUnstockedOpportunity).length})` },
    { id: 'stop', label: `Slow / stop (${active.buyPlan.filter((x) => x.action === 'STOP' || x.action === 'SLOW DOWN').length})` },
    { id: 'all', label: `All segments (${active.buyPlan.length})` },
  ];

  return (
    <div className="space-y-4">
      <Card
        title="What we should be looking for"
        subtitle="Ranked by units short against demand. Segments with a losing gross history are excluded — chasing demand into a money-loser is the most expensive mistake this list could cause."
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          {filters.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded border px-2.5 py-1 text-xs font-bold transition-colors ${
                filter === f.id ? 'border-brand-red bg-brand-red text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
              }`}
            >
              {f.label}
            </button>
          ))}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter make or model…"
            className="ml-auto w-52 rounded border border-slate-300 px-2.5 py-1 text-sm"
          />
        </div>

        {rows.length === 0 ? (
          <Empty>No segments match.</Empty>
        ) : (
          <Table head={[
            { label: 'Segment' }, { label: 'Action' },
            { label: 'Have', align: 'right' }, { label: 'Target', align: 'right' }, { label: 'Gap', align: 'right' },
            { label: 'Demand', align: 'right', title: 'Blended index: VDP views + leads x25 + calls x15 + SRP filters x0.6' },
            { label: 'Demand %', align: 'right' }, { label: 'Supply %', align: 'right' },
            { label: 'Sold', align: 'right' }, { label: 'Days to sell', align: 'right' },
            { label: 'Avg gross', align: 'right' }, { label: 'Score', align: 'right' },
          ]}>
            {rows.slice(0, 100).map((r) => (
              <tr key={r.key} className="row">
                <td className="td">
                  <span className="font-bold text-brand-ink">{r.make} {r.model}</span>
                  {r.isUnstockedOpportunity && <Badge tone="warn" className="ml-2">NOT STOCKED</Badge>}
                </td>
                <td className="td"><Badge tone={actionTone[r.action] ?? 'neutral'}>{r.action ?? '—'}</Badge></td>
                <td className="td text-right">{r.units}</td>
                <td className="td text-right">{r.targetUnits}</td>
                <td className={`td text-right font-bold ${r.unitGap > 0 ? 'text-good' : r.unitGap < 0 ? 'text-bad' : ''}`}>
                  {r.unitGap > 0 ? `+${r.unitGap}` : r.unitGap}
                </td>
                <td className="td text-right">{fmt.int(r.demandIndex)}</td>
                <td className="td text-right">{fmt.pct(r.demandShare, 1)}</td>
                <td className="td text-right">{fmt.pct(r.supplyShare, 1)}</td>
                <td className="td text-right">{r.unitsSold || '—'}</td>
                <td className="td text-right">{fmt.days(r.avgDaysToSell)}</td>
                <td className="td text-right">{fmt.money0(r.avgTotalGross)}</td>
                <td className="td text-right font-bold">{r.score ?? '—'}</td>
              </tr>
            ))}
          </Table>
        )}
        {rows.length > 100 && (
          <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            Showing the top 100 of {rows.length} segments.
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Makes shoppers filter for"
          subtitle="From used-inventory search filters. A make with heavy filtering and thin stock is demand we are sending to a competitor."
        >
          <Table head={[{ label: 'Make' }, { label: 'Filter views', align: 'right' }, { label: 'In stock', align: 'right' }, { label: 'Views per unit', align: 'right' }]}>
            {active.unmetMakeDemand.map((m) => {
              const perUnit = m.unitsInStock ? m.views / m.unitsInStock : null;
              return (
                <tr key={m.make} className="row">
                  <td className="td font-bold capitalize text-brand-ink">{m.make}</td>
                  <td className="td text-right">{fmt.int(m.views)}</td>
                  <td className="td text-right">
                    <span className={m.unitsInStock === 0 ? 'font-bold text-bad' : ''}>{m.unitsInStock}</span>
                  </td>
                  <td className="td text-right">
                    <span className={perUnit > 100 ? 'font-bold text-warn' : ''}>{perUnit == null ? 'none in stock' : fmt.int(perUnit)}</span>
                  </td>
                </tr>
              );
            })}
          </Table>
        </Card>

        <Card title="On-site searches" subtitle="What shoppers typed into site search — the rawest statement of intent we capture.">
          {active.searchTerms.length === 0 ? <Empty>No search data.</Empty> : (
            <div className="flex flex-wrap gap-2 p-4">
              {active.searchTerms.map((t) => (
                <span key={t.term} className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
                  <span className="font-bold text-brand-ink">{t.term}</span>
                  <span className="ml-1.5 text-slate-500 tnum">{t.count}</span>
                </span>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Aging & risk
// ---------------------------------------------------------------------------

export function AgingView({ active, data, scope }) {
  const s = active.health.stats;
  const aged = active.units
    .filter((u) => u.ageDays != null && u.ageDays > 60)
    .sort((a, b) => b.ageDays - a.ageDays);

  const trapped = aged.reduce((sum, u) => sum + (u.totalCost ?? u.cost ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><Stat label="Units over 60 days" value={aged.length} detail={fmt.pct(s.age.over60Share) + ' of used stock'} tone={s.age.over60Share > 0.1 ? 'bad' : 'good'} /></Card>
        <Card><Stat label="Units over 90 days" value={s.age.over90Count} detail="Distressed — act this week" tone={s.age.over90Count > 0 ? 'bad' : 'good'} /></Card>
        <Card><Stat label="Capital tied up past 60d" value={trapped ? fmt.money(trapped) : '—'} detail={mark(data.sources.cost.modeled, 'At cost, aged units only')} tone="warn" /></Card>
        <Card><Stat label="Oldest unit" value={aged.length ? fmt.days(aged[0].ageDays) : '—'} detail={aged.length ? `${aged[0].year} ${aged[0].make} ${aged[0].model}` : 'Nothing past 60 days'} /></Card>
      </div>

      <Card title="Age distribution">
        <div className="p-4"><AgeBar bands={s.age.bands} total={s.age.total} /></div>
      </Card>

      {scope === 'group' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Price bands" subtitle="Where stock sits versus where it sells. A band holding more share than it sells is over-invested.">
            <Table head={[
              { label: 'Band' }, { label: 'Units', align: 'right' }, { label: 'Stock %', align: 'right' },
              { label: 'Sold %', align: 'right' }, { label: 'Days supply', align: 'right' },
              { label: 'Avg age', align: 'right' }, { label: 'Avg gross', align: 'right' },
            ]}>
              {data.group.priceBands.map((b) => {
                const over = b.unitShare - b.soldShare;
                return (
                  <tr key={b.key} className="row">
                    <td className="td font-bold text-brand-ink">{b.label}</td>
                    <td className="td text-right">{b.units}</td>
                    <td className="td text-right">{fmt.pct(b.unitShare)}</td>
                    <td className="td text-right">{fmt.pct(b.soldShare)}</td>
                    <td className="td text-right">
                      <span className={b.daysSupply > 60 ? 'font-bold text-bad' : ''}>{b.daysSupply ?? '—'}</span>
                    </td>
                    <td className="td text-right">
                      <span className={b.avgAge > 50 ? 'font-bold text-bad' : ''}>{fmt.days(b.avgAge)}</span>
                    </td>
                    <td className="td text-right">{fmt.money(b.avgGross)}</td>
                  </tr>
                );
              })}
            </Table>
          </Card>

          <Card title="Acquisition channel" subtitle="Which source fills the lot, and how fresh its units stay.">
            {data.group.buyChannels.length === 0 ? <Empty>No channel data — connect vAuto.</Empty> : (
              <Table head={[{ label: 'Channel' }, { label: 'Units', align: 'right' }, { label: 'Share', align: 'right' }, { label: 'Avg age', align: 'right' }]}>
                {data.group.buyChannels.map((c) => (
                  <tr key={c.channel} className="row">
                    <td className="td font-bold capitalize text-brand-ink">{c.channel.replace('-', ' ')}</td>
                    <td className="td text-right">{c.units}</td>
                    <td className="td text-right">{fmt.pct(c.share)}</td>
                    <td className="td text-right">
                      <span className={c.avgAge > 50 ? 'font-bold text-bad' : ''}>{fmt.days(c.avgAge)}</span>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}

      <Card title={`Aged units (${aged.length})`} subtitle="Oldest first. The diagnosis column says whether the fix is price or exposure.">
        {aged.length === 0 ? <Empty>Nothing past 60 days.</Empty> : (
          <Table head={[
            { label: 'Age', align: 'right' }, { label: 'Vehicle' }, { label: 'Store' },
            { label: 'Price', align: 'right' }, { label: 'Views', align: 'right' },
            { label: 'Attention', align: 'right', title: '1.0 = typical for its age band at this store' },
            { label: 'Photos', align: 'right' }, { label: 'Diagnosis' },
          ]}>
            {aged.slice(0, 60).map((u) => <UnitRow key={u.vin} u={u} />)}
          </Table>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. VIN intelligence
// ---------------------------------------------------------------------------

export function VinView({ active }) {
  const [pick, setPick] = useState('all');
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    let r = active.units;
    if (pick !== 'all') r = r.filter((u) => u.diagnosis === pick);
    if (query.trim()) {
      const q = query.toLowerCase();
      r = r.filter((u) =>
        `${u.year} ${u.make} ${u.model} ${u.trim ?? ''} ${u.vin} ${u.stockNumber ?? ''}`.toLowerCase().includes(q)
      );
    }
    return r;
  }, [active, pick, query]);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <button
          onClick={() => setPick('all')}
          className={`card px-3 py-2.5 text-left transition-colors ${pick === 'all' ? 'ring-2 ring-brand-red' : ''}`}
        >
          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">All used</div>
          <div className="mt-0.5 text-xl font-black tnum">{active.units.length}</div>
        </button>
        {active.diagnoses.map((d) => (
          <button
            key={d.key}
            onClick={() => setPick(d.key)}
            className={`card px-3 py-2.5 text-left transition-colors ${pick === d.key ? 'ring-2 ring-brand-red' : ''}`}
          >
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-500">{d.label}</span>
              {d.severity !== 'none' && <Badge tone={sevTone[d.severity]}>!</Badge>}
            </div>
            <div className="mt-0.5 text-xl font-black tnum">{d.count}</div>
          </button>
        ))}
      </div>

      <Card
        title={`Units (${rows.length})`}
        subtitle="Attention index compares a unit's views per day against the median for its own age band at its own store — so age is not counted twice."
        right={
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="VIN, stock, model…"
            className="w-56 rounded border border-slate-300 px-2.5 py-1 text-sm"
          />
        }
      >
        {rows.length === 0 ? <Empty>No units match.</Empty> : (
          <>
            <Table head={[
              { label: 'Age', align: 'right' }, { label: 'Vehicle' }, { label: 'Store' },
              { label: 'Price', align: 'right' }, { label: 'Views', align: 'right' },
              { label: 'Attention', align: 'right' }, { label: 'Photos', align: 'right' }, { label: 'Diagnosis' },
            ]}>
              {rows.slice(0, 150).map((u) => <UnitRow key={u.vin} u={u} />)}
            </Table>
            {rows.length > 150 && (
              <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
                Showing 150 of {rows.length}. Narrow with the search box.
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

function UnitRow({ u }) {
  const bandColor = AGE_RAMP.find((b) => b.key === u.ageBand)?.color;
  return (
    <tr className="row">
      <td className="td text-right font-bold">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: bandColor }} />
          {fmt.days(u.ageDays)}
        </span>
      </td>
      <td className="td">
        {u.vdpUrl ? (
          <a href={u.vdpUrl} target="_blank" rel="noreferrer" className="font-bold text-brand-red hover:underline">
            {u.year} {u.make} {u.model}
          </a>
        ) : (
          <span className="font-bold text-brand-ink">{u.year} {u.make} {u.model}</span>
        )}
        <span className="ml-1.5 text-xs text-slate-400">{u.stockNumber ?? u.vin.slice(-6)}</span>
      </td>
      <td className="td text-xs text-slate-500">{u.store}</td>
      <td className="td text-right">{fmt.money(u.price)}</td>
      <td className="td text-right">{fmt.int(u.vdpViews)}</td>
      <td className="td text-right">
        <span className={u.attentionIndex >= 1.5 ? 'font-bold text-good' : u.attentionIndex < 0.5 ? 'font-bold text-bad' : ''}>
          {fmt.num(u.attentionIndex, 2)}
        </span>
      </td>
      <td className="td text-right">
        <span className={u.realPhotoCount < 8 ? 'font-bold text-bad' : ''}>{u.realPhotoCount}</span>
      </td>
      <td className="td">
        <Badge tone={sevTone[u.severity]}>{u.diagnosisLabel}</Badge>
        <div className="mt-0.5 max-w-md text-xs text-slate-500">{u.recommendedAction}</div>
      </td>
    </tr>
  );
}
