import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowDown, ArrowUp, Code, Power } from 'lucide-react';
import type { NetNode } from '../../types/network';
import { catalogEntry } from '../../nodes/catalog';
import { defaultPipe } from '../../simulation/NetworkManager';
import { pipeAddress } from '../../simulation/RadioModel';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { KindIcon } from '../common/KindIcon';

export type NetFlowNode = Node<{ node: NetNode }, 'net'>;
export type VisualState = 'connected' | 'disconnected' | 'active' | 'off' | 'idle';
const ACTIVE_US = 150_000;

/** Visual state, derived only from what the engine reported. */
export function useNodeState(id: string): { state: VisualState; tx: boolean; rx: boolean } {
  const code = useSim((s) => {
    const n = s.nodes[id];
    if (s.status === 'stopped' && s.timeUs === 0) return 'idle||';
    if (!n || n.health === 'off') return 'off||';
    // "Recently" scales with speed so the light stays visible when time runs fast.
    const recent = (t: number | null) => t !== null && s.status !== 'stopped' && s.timeUs - t < ACTIVE_US * Math.max(s.speed, 0.05);
    const tx = recent(n.lastTxUs), rx = recent(n.lastRxUs);
    return `${tx || rx ? 'active' : n.health}|${tx ? 1 : ''}|${rx ? 1 : ''}`;
  });
  const [state, tx, rx] = code.split('|');
  return { state: state as VisualState, tx: !!tx, rx: !!rx };
}
export const STATE_COLOR: Record<VisualState, string> = { connected: 'var(--ok)', disconnected: 'var(--bad)', active: 'var(--busy)', off: 'var(--idle)', idle: 'var(--idle)' };

export const NetNodeView = memo(function NetNodeView({ data: { node }, selected }: NodeProps<NetFlowNode>) {
  const t = useT(), lang = useUi((s) => s.lang), { state, tx, rx } = useNodeState(node.id);
  const rssi = useSim((s) => { const r = s.nodes[node.id]?.lastRssi; return r == null ? null : Math.round(r); });
  const display = useSim((s) => s.nodes[node.id]?.display ?? null);
  const scriptError = useSim((s) => s.nodes[node.id]?.scriptError ?? null);
  const r = node.radio, pipe = r ? defaultPipe(r) : null;
  const bars = rssi === null ? 0 : rssi > -55 ? 4 : rssi > -68 ? 3 : rssi > -80 ? 2 : 1;
  return (
    <div className={`net-node ${selected ? 'is-selected' : ''}`} data-state={state} data-testid={`node-${node.name}`}>
      {node.kind !== 'analyzer' && <><Handle type="target" position={Position.Left} /><Handle type="source" position={Position.Right} /></>}
      <div className="flex items-center gap-1.5 px-2 h-8 border-b border-line">
        <span className="text-muted"><KindIcon kind={node.kind} /></span>
        <b className="flex-1 truncate text-[12px] font-semibold">{node.name}</b>
        {node.script?.enabled && <Code size={12} className={scriptError ? 'text-bad' : 'text-muted'} aria-label={t('tab_script')} />}
        <span className="text-muted tabular-nums">#{node.nodeId}</span>
      </div>
      <div className="px-2 py-1.5 space-y-0.5">
        <div className="text-muted truncate" dir="auto">{node.hardware?.moduleType ?? t(`k_${node.kind}`)}</div>
        {r && <div className="flex justify-between font-mono text-[11px]"><span>{pipe === null ? r.txAddress : pipeAddress(r, pipe)}</span><span>{t('channelShort', { n: r.channel })}</span></div>}
        {!r && display !== null && <div className="font-mono truncate" title={display}>{display}</div>}
        <div className="flex items-center gap-1" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
          {state === 'off' ? <Power size={11} color={STATE_COLOR.off} /> : <span className="size-2 rounded-full shrink-0" style={{ background: STATE_COLOR[state] }} />}
          <span className="flex-1 truncate">{t(`st_${state}`)}</span>
          {catalogEntry(node.kind).hasRadio && <>
            <ArrowUp size={12} aria-label="TX" color={tx ? 'var(--busy)' : 'var(--line)'} /><ArrowDown size={12} aria-label="RX" color={rx ? 'var(--busy)' : 'var(--line)'} />
            <span className="flex items-end gap-px h-3" dir="ltr" title={`${t('rssiEst')} ${rssi ?? '–'} dBm`}>{[1, 2, 3, 4].map((i) => <i key={i} className="w-[3px] rounded-[1px]" style={{ height: 2 + i * 2.5, background: i <= bars ? 'var(--fg)' : 'var(--line)' }} />)}</span>
            <span className="tabular-nums w-8 text-end" dir="ltr">{rssi ?? '–'}</span>
          </>}
        </div>
      </div>
    </div>
  );
});
export type GroupFlowNode = Node<{ name: string }, 'group-box'>;
export const GroupBox = ({ data }: NodeProps<GroupFlowNode>) => <div className="size-full rounded-lg border border-dashed border-muted/70 bg-raised/25"><span className="absolute -top-5 start-1 text-[12px] text-muted">{data.name}</span></div>;
