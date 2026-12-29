import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { PacketRecord, PacketStatus } from '../../types/simulation';
import { bytesToText, toAscii, toHex, tryJson } from '../../utils/bytes';
import { packetsToCsv } from '../../services/export';
import { exportText } from '../../services/projects';
import { useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useT } from '../../i18n';
import { Button, Empty, IconButton, Ltr, Select, TextInput, Toggle } from '../common/ui';
import { formatTime } from '../Toolbar/Toolbar';

type View = 'auto' | 'hex' | 'ascii' | 'json';
const ROW = 28;
const STATUS_COLOR: Record<PacketStatus, string> = { QUEUED: 'var(--muted)', IN_AIR: 'var(--busy)', ACKED: 'var(--ok)', DELIVERED: 'var(--ok)', DELIVERED_NO_ACK: 'var(--warn)', LOST: 'var(--bad)' };
export const showPayload = (b: number[], v: View) => (v === 'hex' ? toHex(b) : v === 'ascii' ? toAscii(b) : v === 'json' ? (tryJson(b) === undefined ? null : JSON.stringify(tryJson(b))) : bytesToText(b) || toHex(b));

/** Fixed-height rows; only those in view are rendered. */
export function PacketInspector() {
  const t = useT(), packets = useSim((s) => s.packets), network = useProject((s) => s.network);
  const [node, setNode] = useState(''), [status, setStatus] = useState<PacketStatus | ''>(''), [query, setQuery] = useState(''), [view, setView] = useState<View>('auto'), [follow, setFollow] = useState(true), [open, setOpen] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null), [scroll, setScroll] = useState({ top: 0, height: 300 });
  const names = useMemo(() => new Map(network.nodes.map((n) => [n.id, n.name])), [network.nodes]);
  const name = (id: string | null) => (id === null ? null : names.get(id) ?? id);
  const rows = useMemo(() => {
    const q = query.trim().replace(/^#/, '');
    return packets.filter((p) => (!node || p.sourceId === node || p.destId === node || p.receptions.some((r) => r.nodeId === node)) && (!status || p.status === status) && (!q || String(p.id) === q));
  }, [packets, node, status, query]);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [rows, follow]);
  useEffect(() => { const el = box.current!, ro = new ResizeObserver(() => setScroll((s) => ({ ...s, height: el.clientHeight }))); ro.observe(el); return () => ro.disconnect(); }, []);
  const first = Math.max(0, Math.floor(scroll.top / ROW) - 5), last = Math.min(rows.length, first + Math.ceil(scroll.height / ROW) + 12);
  const detail = open === null ? undefined : packets.find((p) => p.id === open);
  const COLS = ['c_id', 'c_source', 'c_dest', 'c_pipe', 'c_channel', 'c_payload', 'c_length', 'c_time', 'c_delay', 'c_retries', 'c_ack', 'c_status'];
  return (
    <div className="h-full flex min-h-0">
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
          <div className="w-24"><TextInput value={query} onChange={setQuery} placeholder={t('searchPacket')} /></div>
          <div className="w-28"><Select label={t('allNodes')} value={node} options={[['', t('allNodes')], ...network.nodes.filter((n) => n.radio).map((n) => [n.id, n.name] as const)]} onChange={setNode} /></div>
          <div className="w-28"><Select label={t('allStatuses')} value={status} options={[['', t('allStatuses')] as const, ...(Object.keys(STATUS_COLOR) as PacketStatus[]).map((s) => [s, t(`s_${s}`)] as const)]} onChange={setStatus} /></div>
          <div className="w-20"><Select label={t('viewAs')} value={view} options={[['auto', t('viewAs')], ['hex', 'HEX'], ['ascii', 'ASCII'], ['json', 'JSON']] as const} onChange={setView} /></div>
          <Toggle label={t('follow')} value={follow} onChange={setFollow} /><span className="flex-1 text-muted text-end tabular-nums whitespace-nowrap">{t('shown', { n: rows.length, total: packets.length })}</span>
          <Button disabled={!rows.length} onClick={() => void exportText('packets', 'csv', packetsToCsv(rows, name))}>{t('exportCsv')}</Button><Button disabled={!rows.length} onClick={() => void exportText('packets', 'json', JSON.stringify(rows.map((p) => ({ ...p, source: name(p.sourceId), destination: name(p.destId), payloadHex: toHex(p.payload, '') })), null, 2))}>{t('exportJson')}</Button>
        </div>
        <div ref={box} className="flex-1 overflow-auto" data-testid="packet-table" onScroll={(e) => { const el = e.currentTarget; setScroll({ top: el.scrollTop, height: el.clientHeight }); }} onWheel={(e) => { if (e.deltaY < 0) setFollow(false); }}>
          {!rows.length ? <Empty>{t(packets.length ? 'noMatch' : 'noPackets')}</Empty> :
            <table className="table"><thead><tr>{COLS.map((c) => <th key={c}>{t(c)}</th>)}</tr></thead><tbody>
              {first > 0 && <tr style={{ height: first * ROW }} />}
              {rows.slice(first, last).map((p) => <tr key={p.id} className="row-btn cursor-pointer" aria-selected={p.id === open} onClick={() => { setOpen(p.id); setFollow(false); }}>
                <td>#{p.id}</td><td>{name(p.sourceId)}</td><td>{p.broadcast ? t('broadcast') : name(p.destId) ?? <span className="text-muted">{t('unknownDest')}</span>}</td><td>{p.broadcast ? 'BC' : p.pipe ?? '–'}</td><td>{p.channel}</td>
                <td className="font-mono max-w-52 truncate"><Ltr>{showPayload(p.payload, view) ?? <span className="text-muted">{t('notJson')}</span>}</Ltr></td><td>{p.payload.length}</td><td><Ltr>{formatTime(p.createdUs)}</Ltr></td>
                <td>{p.deliveredUs === null ? '–' : <Ltr>{((p.deliveredUs - p.createdUs) / 1000).toFixed(2)} ms</Ltr>}</td><td>{p.retries}</td><td>{t(`a_${p.ack}`)}</td><td><span className="inline-block size-2 rounded-full me-1.5" style={{ background: STATUS_COLOR[p.status] }} />{t(`s_${p.status}`)}</td></tr>)}
              {last < rows.length && <tr style={{ height: (rows.length - last) * ROW }} />}
            </tbody></table>}
        </div>
      </div>
      {detail && <PacketDetails p={detail} name={name} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PacketDetails({ p, name, onClose }: { p: PacketRecord; name: (id: string | null) => string | null; onClose: () => void }) {
  const t = useT(), json = tryJson(p.payload);
  const us = (v: number | null) => <Ltr>{v === null ? '–' : `${v.toFixed(1)} µs`}</Ltr>;
  return (
    <aside className="w-80 border-s border-line overflow-y-auto p-3 space-y-3 select-text" data-testid="packet-details" aria-label={t('packetDetails')}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">{t('packetDetails')} #{p.id}</h3><IconButton label={t('close')} onClick={onClose}><X size={15} /></IconButton></div>
      <p><Ltr>{name(p.sourceId)} → {p.broadcast ? t('broadcast') : name(p.destId) ?? p.address}</Ltr></p>
      <p><span className="inline-block size-2 rounded-full me-1.5" style={{ background: STATUS_COLOR[p.status] }} />{t(`s_${p.status}`)}{p.failure && <> · {t(p.failure)}</>}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 [&_dt]:text-muted tabular-nums"><dt>{t('address')}</dt><dd className="font-mono"><Ltr>{p.address}</Ltr></dd><dt>{t('c_channel')}</dt><dd>{p.channel}</dd><dt>{t('dataRate')}</dt><dd><Ltr>{p.dataRate}bps</Ltr></dd><dt>{t('c_time')}</dt><dd>{us(p.createdUs)}</dd><dt>{t('c_delay')}</dt><dd>{us(p.deliveredUs === null ? null : p.deliveredUs - p.createdUs)}</dd><dt>{t('c_ack')}</dt><dd>{t(`a_${p.ack}`)}</dd></dl>
      <div className="space-y-1 font-mono text-[12px] break-all" dir="ltr"><div><span className="text-muted">HEX </span>{toHex(p.payload)}</div><div><span className="text-muted">ASCII </span>{toAscii(p.payload)}</div>{json !== undefined && <pre className="whitespace-pre-wrap">{JSON.stringify(json, null, 2)}</pre>}{p.ackPayload && <div><span className="text-muted">ACK </span>{showPayload(p.ackPayload, 'auto')}</div>}</div>
      <div><h4 className="font-semibold mb-1">{t('attempts')} ({p.attempts.length})</h4><ol className="space-y-0.5">{p.attempts.map((a) => <li key={a.index} className="flex gap-2"><span className="text-muted w-4">{a.index}</span>{us(a.startUs)}<span className="flex-1 text-end" style={{ color: a.outcome === 'FAILED' ? 'var(--bad)' : undefined }}>{a.reason ? t(a.reason) : a.outcome === 'ACKED' ? 'ACK' : '✓'}</span></li>)}</ol></div>
      {p.receptions.length > 0 && <div><h4 className="font-semibold mb-1">{t('receptions')}</h4><ul>{p.receptions.map((r, i) => <li key={i} className="flex gap-2"><span className="flex-1 truncate">{name(r.nodeId)}{r.duplicate && ` (${t('isDuplicate')})`}{r.corrupted && ` (${t('corrupted')})`}</span><Ltr className="text-muted tabular-nums">{r.pipe === null ? 'BC' : `P${r.pipe}`} · {r.rssi.toFixed(1)} dBm</Ltr></li>)}</ul></div>}
    </aside>
  );
}
