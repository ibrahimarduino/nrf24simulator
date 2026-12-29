import { useMemo, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { saveRun } from '../../services/projects';
import { Button, Empty, Ltr, Tip } from '../common/ui';

const RECENT_US = 2_000_000;
interface Series { key: string; name: string; color: string }
type Row = Record<string, number | string | null>;

export function Dashboard() {
  const t = useT(), { totals, nodes, bins, timeUs, status } = useSim(), network = useProject((s) => s.network);
  const [table, setTable] = useState(false);
  const radios = network.nodes.filter((n) => n.radio);
  const states = radios.map((n) => nodes[n.id]).filter(Boolean);
  const active = states.filter((s) => s.health !== 'off' && timeUs > 0 && Math.max(s.lastTxUs ?? -Infinity, s.lastRxUs ?? -Infinity) > timeUs - RECENT_US).length;
  const off = network.nodes.filter((n) => (nodes[n.id]?.health ?? (n.powered ? '' : 'off')) === 'off').length;
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '–');
  const c = totals;
  // The bin being filled would look like a sudden drop, so only whole seconds are drawn.
  const series = useMemo(() => bins.filter((b) => (b.t + 1) * 1e6 <= timeUs).map((b) => ({
    x: b.t + 1, sent: b.sent, delivered: b.delivered, lost: b.lost, latency: b.latencyCount ? +(b.latencySumUs / b.latencyCount / 1000).toFixed(3) : null, throughput: +((b.bytesDelivered * 8) / 1000).toFixed(3), traffic: b.bytesOnAir,
  })), [bins, timeUs]);
  const activity = radios.map((n) => ({ x: n.name, sent: nodes[n.id]?.sent ?? 0, received: nodes[n.id]?.received ?? 0 })).sort((a, b) => b.sent + b.received - a.sent - a.received);
  const one = (key: string): Series[] => [{ key, name: t('value'), color: 'var(--s1)' }];
  const line = (title: string, data: Row[], s: Series[]) => <Chart key={title} title={title} data={data} series={s} table={table} kind="line" />;
  return (
    <div className="@container h-full overflow-y-auto p-4">
      <div className="flex justify-end gap-2 mb-3"><Button onClick={() => setTable(!table)}>{t(table ? 'chartView' : 'tableView')}</Button><Button disabled={!c?.completed || status === 'running'} onClick={() => void saveRun()}>{t('saveRun')}</Button></div>
      <div className="grid grid-cols-3 @xl:grid-cols-4 @3xl:grid-cols-6 gap-px bg-line border border-line rounded overflow-hidden mb-4" data-testid="stats">
        <Stat label={t('totalNodes')} value={network.nodes.length} /><Stat label={t('activeNodes')} value={active} tip={t('tip_activeNodes')} /><Stat label={t('offlineNodes')} value={off} />
        <Stat label={t('packetsSent')} value={c?.completed ?? 0} /><Stat label={t('packetsReceived')} value={c?.delivered ?? 0} /><Stat label={t('lostPackets')} value={c?.lost ?? 0} />
        <Stat label={t('successTx')} value={c?.success ?? 0} tip={t('tip_success')} /><Stat label={t('failedTx')} value={c?.failed ?? 0} tip={t('tip_success')} /><Stat label={t('avgLatency')} value={c?.latencyCount ? `${(c.latencySumUs / c.latencyCount / 1000).toFixed(2)} ms` : '–'} />
        <Stat label={t('pdr')} value={c ? pct(c.delivered, c.completed) : '–'} /><Stat label={t('retryRate')} value={c ? pct(c.retransmissions, c.attempts) : '–'} tip={t('tip_retryRate')} /><Stat label={t('throughput')} value={c && timeUs > 0 ? `${((c.payloadBytesDelivered * 8) / (timeUs / 1e6) / 1000).toFixed(2)} kbps` : '–'} tip={t('tip_throughput')} />
      </div>
      {!series.length ? <Empty>{t('chartEmpty')}</Empty> : <div className="grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] gap-4">
        {line(t('ch_tx'), series, [{ key: 'sent', name: t('sent'), color: 'var(--s1)' }, { key: 'delivered', name: t('delivered'), color: 'var(--s2)' }])}
        {line(t('ch_loss'), series, one('lost'))}{line(t('ch_latency'), series, one('latency'))}{line(t('ch_throughput'), series, one('throughput'))}
        <Chart title={t('ch_activity')} data={activity} series={[{ key: 'sent', name: t('sent'), color: 'var(--s1)' }, { key: 'received', name: t('received'), color: 'var(--s2)' }]} table={table} kind="bar" />
        {line(t('ch_traffic'), series, one('traffic'))}</div>}
    </div>
  );
}

const Stat = ({ label, value, tip }: { label: string; value: ReactNode; tip?: string }) => { const l = <span className="text-[12px] text-muted">{label}</span>; return <div className="bg-panel px-3 py-2">{tip ? <Tip text={tip}><span tabIndex={0} className="underline decoration-dotted decoration-muted/60 underline-offset-4">{l}</span></Tip> : l}<div className="text-lg font-semibold tabular-nums"><Ltr>{value}</Ltr></div></div>; };

function Chart({ title, data, series, table, kind }: { title: string; data: Row[]; series: Series[]; table: boolean; kind: 'line' | 'bar' }) {
  const t = useT(), rtl = useUi((s) => s.lang === 'ar');
  const axis = { stroke: 'var(--line)', tick: { fill: 'var(--muted)', fontSize: 11 }, tickLine: false };
  const tip = <Tooltip isAnimationActive={false} cursor={kind === 'line' ? { stroke: 'var(--muted)' } : { fill: 'var(--raised)' }} contentStyle={{ background: 'var(--raised)', border: '1px solid var(--line)', borderRadius: 4, fontSize: 12, direction: rtl ? 'rtl' : 'ltr' }} itemStyle={{ color: 'var(--fg)' }} labelStyle={{ color: 'var(--muted)' }} labelFormatter={(l) => (kind === 'line' ? `${l} s` : String(l))} />;
  const legend = series.length > 1 ? <Legend iconType="plainline" iconSize={12} wrapperStyle={{ fontSize: 12 }} formatter={(v: string) => <span style={{ color: 'var(--fg)' }}>{v}</span>} /> : null;
  return (
    <figure className="border border-line rounded bg-panel p-3 min-w-0"><figcaption className="font-semibold mb-2">{title}</figcaption>
      <div className="h-48 overflow-auto" dir="ltr">
        {table ? <table className="table" dir={rtl ? 'rtl' : 'ltr'}><thead><tr><th>{kind === 'line' ? `${t('c_time')} (s)` : t('name')}</th>{series.map((s) => <th key={s.key}>{s.name}</th>)}</tr></thead><tbody>{(kind === 'line' ? [...data].reverse() : data).map((r) => <tr key={String(r.x)}><td>{r.x}</td>{series.map((s) => <td key={s.key}>{r[s.key] ?? '–'}</td>)}</tr>)}</tbody></table> :
          kind === 'line' ? <ResponsiveContainer width="100%" height="100%"><LineChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -8 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="x" type="number" domain={['dataMin', 'dataMax']} allowDecimals={false} unit="s" {...axis} /><YAxis domain={[0, 'auto']} width={48} {...axis} axisLine={false} />{tip}{legend}
            {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={data.length === 1} activeDot={{ r: 4 }} isAnimationActive={false} />)}</LineChart></ResponsiveContainer>
            : <div style={{ height: Math.max(185, data.length * 34 + 50) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} layout="vertical" barGap={2} barSize={9} margin={{ top: 4, right: 16, bottom: 0, left: 0 }}><CartesianGrid horizontal={false} stroke="var(--line)" /><XAxis type="number" allowDecimals={false} {...axis} /><YAxis dataKey="x" type="category" width={86} interval={0} {...axis} />{tip}{legend}
              {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[0, 4, 4, 0]} isAnimationActive={false} />)}</BarChart></ResponsiveContainer></div>}
      </div>
    </figure>
  );
}
