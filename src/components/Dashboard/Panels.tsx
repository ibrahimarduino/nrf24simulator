import { useEffect, useMemo, useRef, useState } from 'react';
import { validateNetwork } from '../../simulation/Validation';
import { managerFor, useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { describePayload } from '../../utils/bytes';
import { linkColor, linkReason } from '../Canvas/Canvas';
import { Button, Empty, Ltr, Select, Toggle } from '../common/ui';
import { formatTime } from '../Toolbar/Toolbar';

/** Every ordered pair of radios with physical and logical status kept apart. */
export function LinksPanel() {
  const t = useT(), network = useProject((s) => s.network), selected = useProject((s) => s.selected);
  const [mine, setMine] = useState(false), [ok, setOk] = useState(false);
  const all = useMemo(() => managerFor(network).evaluateAll(), [network]);
  const rows = all.filter((r) => (!mine || selected.includes(r.from) || selected.includes(r.to)) && (!ok || r.usable));
  const name = (id: string) => managerFor(network).nodes.get(id)!.name;
  return (
    <div className="h-full flex flex-col"><div className="flex gap-6 px-3 py-1.5"><Toggle label={t('linksOnlySelected')} value={mine} onChange={setMine} /><Toggle label={t('linksOnlyUsable')} value={ok} onChange={setOk} /><span className="flex-1 self-center text-end text-muted">{t('shown', { n: rows.length, total: all.length })}</span></div>
      <div className="flex-1 overflow-auto">{!all.length ? <Empty>{t('noRadios')}</Empty> : <table className="table"><thead><tr>{['from', 'to', 'distance', 'rssiEst', 'margin', 'quality', 'physicalOk', 'logicalOk', 'result'].map((k) => <th key={k}>{t(k)}</th>)}</tr></thead><tbody>
        {rows.slice(0, 1000).map((r) => { const reason = linkReason(r); return <tr key={`${r.from}|${r.to}`} className="row-btn cursor-pointer" onClick={() => useProject.getState().select([r.from])}><td>{name(r.from)}</td><td>{name(r.to)}</td><td><Ltr>{r.physical.distanceM.toFixed(1)} m</Ltr></td><td><Ltr>{r.physical.rssi.toFixed(1)} dBm</Ltr></td><td><Ltr>{r.physical.marginDb.toFixed(1)} dB</Ltr></td><td>{t(`q_${r.quality}`)}</td>
          <td>{r.physical.ok ? '✓' : `✗ ${t(r.physical.reason!)}`}</td><td>{r.logical.length ? `✗ ${r.logical.map((x) => t(x)).join(' · ')}` : '✓'}</td><td><span className="inline-block size-2 rounded-full me-1.5" style={{ background: linkColor(r) }} />{r.reliable ? t('usable') : r.usable ? `${t('usableNoAck')} (${t(reason!)})` : reason && t(reason)}</td></tr>; })}
      </tbody></table>}</div></div>
  );
}

const LEVEL = { info: 'var(--fg)', rx: 'var(--ok)', tx: 'var(--accent)', warn: 'var(--warn)', error: 'var(--bad)' };
export function SerialPanel() {
  const t = useT(), logs = useSim((s) => s.logs), network = useProject((s) => s.network), filter = useUi((s) => s.serialFilter), set = useUi((s) => s.set), box = useRef<HTMLDivElement>(null);
  const names = useMemo(() => new Map(network.nodes.map((n) => [n.id, n.name])), [network.nodes]);
  const rows = useMemo(() => {
    if (!filter) return logs;
    const f = network.nodes.find((n) => n.id === filter), m = managerFor(network);
    // A serial monitor shows the node it is wired to, or the radio behind a board.
    const ids = new Set([filter]);
    if (f?.kind === 'serial_monitor') for (const w of m.wired(f.id)) { ids.add(w.id); if (!w.radio) for (const r of m.wired(w.id)) if (r.radio) ids.add(r.id); }
    return logs.filter((l) => l.nodeId && ids.has(l.nodeId));
  }, [logs, filter, network]);
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight; }, [rows]);
  return (
    <div className="h-full flex flex-col"><div className="flex gap-2 px-3 py-1.5"><div className="w-48"><Select label={t('allNodes')} value={filter} options={[['', t('allNodes')], ...network.nodes.filter((n) => n.radio || n.kind === 'serial_monitor').map((n) => [n.id, n.name] as const)]} onChange={(serialFilter) => set({ serialFilter })} /></div><Button onClick={() => useSim.getState().clearLogs()}>{t('clear')}</Button></div>
      <div ref={box} className="flex-1 overflow-auto px-3 pb-2 font-mono text-[12px] leading-5 select-text" dir="ltr" data-testid="serial">{!rows.length ? <Empty>{t('noLogs')}</Empty> : rows.slice(-500).map((l) => <div key={l.seq} className="whitespace-pre-wrap break-all"><span className="text-muted">{formatTime(l.tUs)} {names.get(l.nodeId ?? '') ?? ''} </span><span style={{ color: LEVEL[l.level] }}>{l.text}</span></div>)}</div></div>
  );
}

export function AnalyzerPanel() {
  const t = useT(), captures = useSim((s) => s.captures), nodes = useProject((s) => s.network.nodes), name = (id: string) => nodes.find((n) => n.id === id)?.name ?? id;
  if (!nodes.some((n) => n.kind === 'analyzer')) return <Empty>{t('noAnalyzer')}</Empty>;
  if (!captures.length) return <Empty>{t('noCaptures')}</Empty>;
  return <div className="h-full overflow-auto"><table className="table"><thead><tr>{['k_analyzer', 'c_time', 'frameKind', 'c_id', 'attempt', 'c_channel', 'address', 'rssiEst', 'c_length', 'c_payload', 'crc'].map((k) => <th key={k}>{t(k)}</th>)}</tr></thead><tbody>
    {captures.slice(-300).reverse().map((c) => <tr key={c.seq}><td>{name(c.analyzerId)}</td><td><Ltr>{formatTime(c.tUs)}</Ltr></td><td>{c.kind}</td><td>#{c.packetId}</td><td>{c.attempt}</td><td>{c.channel}</td><td className="font-mono">{c.address}</td><td><Ltr>{c.rssi.toFixed(1)} dBm</Ltr></td><td>{c.length}</td><td className="font-mono max-w-72 truncate"><Ltr>{c.length ? describePayload(c.payload) : '–'}</Ltr></td><td style={{ color: c.crcOk ? undefined : 'var(--bad)' }}>{t(c.crcOk ? 'crcOk' : 'crcBad')}</td></tr>)}
  </tbody></table></div>;
}

export function useIssues() { const network = useProject((s) => s.network); return useMemo(() => validateNetwork(network), [network]); }
export function ProblemsPanel() {
  const t = useT(), issues = useIssues(), nodes = useProject((s) => s.network.nodes);
  if (!issues.length) return <Empty>{t('noProblems')}</Empty>;
  return <ul className="h-full overflow-auto p-2">{issues.map((i, k) => <li key={k}><button type="button" className="row-btn w-full text-start flex gap-3 px-2 py-1 rounded" onClick={() => i.nodeId && useProject.getState().select([i.nodeId])}><span className="w-12 shrink-0" style={{ color: i.severity === 'error' ? 'var(--bad)' : 'var(--warn)' }}>{t(i.severity)}</span><b className="w-32 shrink-0 truncate font-semibold">{nodes.find((n) => n.id === i.nodeId)?.name}</b><span>{t(i.code, i.params)}</span></button></li>)}</ul>;
}
