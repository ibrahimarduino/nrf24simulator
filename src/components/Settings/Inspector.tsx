import type { ReactNode } from 'react';
import { Copy, Power, Send, Settings2, Trash2 } from 'lucide-react';
import type { NetEdge, NetNode } from '../../types/network';
import { pipeAddress } from '../../simulation/RadioModel';
import { managerFor, useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { linkColor, linkReason } from '../Canvas/Canvas';
import { STATE_COLOR, useNodeState } from '../Nodes/NetNodeView';
import { KindIcon } from '../common/KindIcon';
import { Button, Field, IconButton, Ltr, Select, TextInput } from '../common/ui';
import { EnvironmentForm } from './EnvironmentForm';

export function Inspector() {
  const t = useT(), network = useProject((s) => s.network), selected = useProject((s) => s.selected), selectedEdges = useProject((s) => s.selectedEdges);
  const node = selected.length === 1 && !selectedEdges.length ? network.nodes.find((n) => n.id === selected[0]) : undefined;
  const edge = !selected.length && selectedEdges.length === 1 ? network.edges.find((e) => e.id === selectedEdges[0]) : undefined;
  const count = selected.length + selectedEdges.length;
  return (
    <aside className="w-72 border-s border-line bg-panel overflow-y-auto p-3.5" aria-label={t('inspector')}>
      {node ? <NodeInspector node={node} /> : edge ? <EdgeInspector edge={edge} /> : count > 0 ? <MultiInspector count={count} /> : <><h2 className="font-semibold mb-3">{t('environment')}</h2><EnvironmentForm /></>}
    </aside>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex justify-between gap-3 py-0.5"><dt className="text-muted">{label}</dt><dd className="tabular-nums text-end min-w-0 truncate">{children}</dd></div>;

function MultiInspector({ count }: { count: number }) {
  const t = useT(), p = useProject.getState(), nodes = useProject((s) => s.selected.length), grouped = useProject((s) => s.network.nodes.some((n) => s.selected.includes(n.id) && n.groupId));
  return <div className="space-y-3"><h2 className="font-semibold">{t('selectedCount', { n: count })}</h2><div className="flex flex-wrap gap-2">
    {nodes > 1 && !grouped && <Button onClick={() => p.group(`${t('group')} ${p.network.groups.length + 1}`)}>{t('group')}</Button>}{grouped && <Button onClick={p.ungroup}>{t('ungroup')}</Button>}
    {nodes > 0 && <Button onClick={() => { p.copy(); p.paste(); }}><Copy size={14} />{t('duplicate')}</Button>}<Button variant="danger" onClick={p.removeSelected}><Trash2 size={14} />{t('delete')}</Button></div></div>;
}

function NodeInspector({ node }: { node: NetNode }) {
  const t = useT(), set = useUi((s) => s.set), network = useProject((s) => s.network), rt = useSim((s) => s.nodes[node.id]), { state } = useNodeState(node.id);
  const m = managerFor(network), p = useProject.getState();
  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center gap-2"><KindIcon kind={node.kind} size={18} /><h2 className="font-semibold truncate flex-1" dir="auto">{node.name}</h2><span className="text-muted">#{node.nodeId}</span></div>
        <div className="flex items-center gap-1.5 mt-1 text-muted"><span className="size-2 rounded-full" style={{ background: STATE_COLOR[state] }} />{t(`st_${state}`)} · {t(`k_${node.kind}`)}</div>
      </div>
      <div className="flex items-center gap-1">
        <Button className="flex-1" data-testid="open-node-settings" onClick={() => set({ dialog: { type: 'node', id: node.id } })}><Settings2 size={15} />{t('openSettings')}</Button>
        {node.radio && <IconButton label={t('sendMessage')} data-testid="send-message" onClick={() => set({ dialog: { type: 'send', id: node.id } })}><Send size={16} /></IconButton>}
        <IconButton label={t(node.powered ? 'powerOff' : 'powerOn')} active={node.powered} onClick={() => p.updateNode(node.id, { powered: !node.powered })}><Power size={16} /></IconButton>
        <IconButton label={t('delete')} onClick={p.removeSelected}><Trash2 size={16} /></IconButton>
      </div>
      {rt?.scriptError && <p className="text-bad break-words" dir="ltr">{rt.scriptError}</p>}
      {node.radio && <>
        <section><h3 className="font-semibold mb-1.5">{t('reachable')}</h3>
          {m.radios().length < 2 && <p className="text-muted">{t('noRadios')}</p>}
          <ul className="space-y-2">{m.radios().filter((o) => o.id !== node.id).map((o) => {
            const r = m.evaluate(node, o), reason = linkReason(r);
            return <li key={o.id}><button type="button" className="w-full text-start" onClick={() => p.select([o.id])}>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full shrink-0" style={{ background: linkColor(r) }} /><span className="flex-1 truncate" dir="auto">{o.name}</span><Ltr className="text-muted tabular-nums">{Math.round(r.physical.rssi)} dBm · {r.physical.distanceM.toFixed(1)} m</Ltr></span>
              <span className="block ps-3.5 text-[12px] text-muted">{t(r.usable ? 'canSend' : 'cannotSend')}{reason && <> · {t(reason)}</>}</span></button></li>;
          })}</ul>
        </section>
        {rt && <section><h3 className="font-semibold mb-1.5">{t('statistics')}</h3><dl>
          <Row label={t('sent')}>{rt.sent}</Row><Row label={t('acked')}>{rt.acked}</Row><Row label={t('failed')}>{rt.failed}</Row><Row label={t('received')}>{rt.received}</Row><Row label={t('duplicates')}>{rt.duplicates}</Row>
          <Row label={t('retransmissions')}>{rt.retransmissions}</Row><Row label={t('rejectedWrites')}>{rt.rejectedWrites}</Row><Row label={t('avgCurrent')}><Ltr>{rt.avgCurrentMa.toFixed(2)} mA</Ltr></Row></dl></section>}
      </>}
      {!node.radio && rt?.display != null && <section><h3 className="font-semibold mb-1">{t('lastValue')}</h3><p className="font-mono break-all select-text" dir="ltr">{rt.display}</p></section>}
    </div>
  );
}

function EdgeInspector({ edge }: { edge: NetEdge }) {
  const t = useT(), network = useProject((s) => s.network), m = managerFor(network), p = useProject.getState();
  const a = m.nodes.get(edge.source)!, b = m.nodes.get(edge.target)!;
  const remove = <Button variant="danger" onClick={p.removeSelected}><Trash2 size={14} />{t('delete')}</Button>;
  const title = <h2 className="font-semibold"><Ltr>{a.name} {edge.kind === 'rf' ? '→' : '–'} {b.name}</Ltr></h2>;
  if (edge.kind === 'wire') return <div className="space-y-3">{title}<p className="text-muted">{t('wireLink')}</p>{remove}</div>;
  const r = m.evaluate(a, b, edge.address), reason = linkReason(r), pipe = edge.pipe ?? 1;
  const ok = (v: boolean) => <span style={{ color: v ? 'var(--ok)' : 'var(--bad)' }}>{v ? '✓' : '✗'}</span>;
  return (
    <div className="space-y-3">{title}
      <p className="text-muted leading-5">{t('linkNote')}</p>
      <dl><Row label={t('physicalOk')}>{ok(r.physical.ok)}</Row><Row label={t('logicalOk')}>{ok(!r.logical.length)}</Row><Row label={t('quality')}>{t(`q_${r.quality}`)}</Row><Row label={t('distance')}><Ltr>{r.physical.distanceM.toFixed(1)} m</Ltr></Row><Row label={t('rssiEst')}><Ltr>{r.physical.rssi.toFixed(1)} dBm</Ltr></Row><Row label={t('margin')}><Ltr>{r.physical.marginDb.toFixed(1)} dB</Ltr></Row></dl>
      {reason && <ul className="text-bad space-y-0.5">{[...new Set([...r.logical, r.physical.reason, r.ackIssue])].filter(Boolean).map((x) => <li key={x}>{t(x!)}</li>)}</ul>}
      <Field label={t('targetPipe')}><Select value={pipe} options={b.radio!.pipes.map((x, i) => [i, `${t('pipe', { n: i })}${x.enabled ? '' : ` (${t('off')})`}`] as const)} onChange={(i) => p.updateEdge(edge.id, { pipe: i, address: pipeAddress(b.radio!, i) })} /></Field>
      <Field label={t('address')}><TextInput ltr maxLength={10} value={edge.address ?? ''} onChange={(v) => { if (/^[0-9a-f]*$/i.test(v)) p.updateEdge(edge.id, { address: v.toUpperCase() }); }} /></Field>
      <div className="flex flex-wrap gap-2">{edge.address !== pipeAddress(b.radio!, pipe) && <Button onClick={() => p.updateEdge(edge.id, { address: pipeAddress(b.radio!, pipe) })}>{t('reprogram')}</Button>}{remove}</div>
    </div>
  );
}
