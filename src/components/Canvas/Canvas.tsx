import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { Background, BackgroundVariant, ConnectionMode, MarkerType, MiniMap, ReactFlow, SelectionMode, ViewportPortal, getViewportForBounds, useReactFlow, type Connection, type EdgeChange, type NodeChange, type ReactFlowInstance } from '@xyflow/react';
import { Focus, Grid3x3, Magnet, Map as MapIcon, Radius, Waypoints, ZoomIn, ZoomOut } from 'lucide-react';
import type { NetNode, NodeKind } from '../../types/network';
import { CATALOG } from '../../nodes/catalog';
import type { LinkReport } from '../../simulation/NetworkManager';
import { managerFor, useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { Button, IconButton } from '../common/ui';
import { GroupBox, NetNodeView, STATE_COLOR, type GroupFlowNode, type NetFlowNode } from '../Nodes/NetNodeView';
import { AirLayer } from './AirLayer';
import { FloatingEdge, type FloatingFlowEdge } from './FloatingEdge';

const nodeTypes = { net: NetNodeView, 'group-box': GroupBox };
const edgeTypes = { floating: FloatingEdge };
const GRID = 20;
/** Leaves room for the floating toolbar. */
const FIT_PADDING = { top: '60px', bottom: '24px', left: '32px', right: '32px' } as const;
/**
 * Shows the whole network. React Flow's own fitView() is queued until the next node update; if the project
 * changes in between, it hits the new project and moves the canvas under the user's pointer.
 */
function showAll(flow: ReactFlowInstance<NetFlowNode | GroupFlowNode, FloatingFlowEdge>, maxZoom: number, duration = 0) {
  const nodes = flow.getNodes(), box = document.querySelector('.react-flow')?.getBoundingClientRect();
  if (nodes.length && box?.width) void flow.setViewport(getViewportForBounds(flow.getNodesBounds(nodes), box.width, box.height, 0.1, maxZoom, FIT_PADDING), { duration });
}
export const DRAG_TYPE = 'application/x-nrf24-kind';

export const linkColor = (r: LinkReport) => (!r.usable ? 'var(--bad)' : r.quality === 'excellent' || r.quality === 'good' ? 'var(--ok)' : r.quality === 'fair' ? 'var(--busy)' : 'var(--warn)');
export const linkReason = (r: LinkReport) => r.logical[0] ?? (r.physical.ok ? r.ackIssue : r.physical.reason);

export function Canvas() {
  const t = useT(), flow = useReactFlow<NetFlowNode | GroupFlowNode, FloatingFlowEdge>();
  const { network, selected, selectedEdges, generation } = useProject();
  const ui = useUi();
  // Re-renders the mini map only when some node changes health.
  useSim((s) => Object.values(s.nodes).map((n) => n.health[0]).join(''));
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});

  const nodes = useMemo(() => {
    const sel = new Set(selected);
    const list: (NetFlowNode | GroupFlowNode)[] = network.nodes.map((n) => ({ id: n.id, type: 'net', position: { x: n.x, y: n.y }, data: { node: n }, selected: sel.has(n.id), measured: sizes[n.id], zIndex: 10 }));
    for (const g of network.groups) {
      const m = network.nodes.filter((n) => n.groupId === g.id);
      if (!m.length) continue;
      const x = Math.min(...m.map((n) => n.x)) - 16, y = Math.min(...m.map((n) => n.y)) - 16;
      const width = Math.max(...m.map((n) => n.x + (sizes[n.id]?.width ?? 184))) + 16 - x, height = Math.max(...m.map((n) => n.y + (sizes[n.id]?.height ?? 92))) + 16 - y;
      list.unshift({ id: `group:${g.id}`, type: 'group-box', position: { x, y }, data: { name: g.name }, width, height, measured: { width, height }, draggable: false, selectable: false, focusable: false, zIndex: -1 });
    }
    return list;
  }, [network.nodes, network.groups, selected, sizes]);

  const edges = useMemo(() => {
    const m = managerFor(network), sel = new Set(selectedEdges);
    const make = (id: string, source: string, target: string, r: LinkReport | null, o: { muted?: boolean; label?: string; offset?: number }): FloatingFlowEdge => {
      const color = r ? linkColor(r) : 'var(--muted)';
      return { id, source, target, type: 'floating', selected: sel.has(id), selectable: !o.muted, focusable: !o.muted, deletable: false, markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 }, data: { color, dashed: r ? !r.reliable : false, wire: !r, offset: o.offset ?? 0, muted: o.muted, label: o.label } };
    };
    const list = network.edges.map((e) => {
      const a = m.nodes.get(e.source)!, b = m.nodes.get(e.target)!;
      if (e.kind === 'wire') return make(e.id, e.source, e.target, null, {});
      const r = m.evaluate(a, b, e.address), reason = linkReason(r);
      const twin = network.edges.some((x) => x.source === e.target && x.target === e.source);
      return make(e.id, e.source, e.target, r, { label: reason && !(r.usable && r.reliable) ? t(reason) : undefined, offset: twin ? 9 : 0 });
    });
    // Everyone the selected node could reach, including nodes it has no link to.
    const focus = selected.length === 1 ? m.nodes.get(selected[0]) : undefined;
    if (ui.showLinks && focus?.radio) {
      for (const o of m.radios()) {
        if (o === focus || network.edges.some((e) => e.kind === 'rf' && ((e.source === focus.id && e.target === o.id) || (e.target === focus.id && e.source === o.id)))) continue;
        const r = m.evaluate(focus, o);
        const reason = linkReason(r);
        list.push(make(`reach:${o.id}`, focus.id, o.id, r, { muted: true, label: reason ? t(reason) : undefined }));
      }
    }
    return list;
  }, [network, selectedEdges, selected, ui.showLinks, t]);

  /** Clicking one member selects its whole group. */
  const withGroups = useCallback((ids: string[]) => {
    const all = useProject.getState().network.nodes, set = new Set(ids);
    const groups = new Set(all.filter((n) => set.has(n.id) && n.groupId).map((n) => n.groupId));
    return all.filter((n) => set.has(n.id) || (n.groupId && groups.has(n.groupId))).map((n) => n.id);
  }, []);

  const onNodesChange = useCallback((changes: NodeChange<NetFlowNode | GroupFlowNode>[]) => {
    const p = useProject.getState();
    const moved = new Map<string, { x: number; y: number }>(), dims: typeof sizes = {};
    let sel: Set<string> | null = null;
    for (const c of changes) {
      if (c.type === 'position' && c.position && Number.isFinite(c.position.x)) moved.set(c.id, c.position);
      else if (c.type === 'dimensions' && c.dimensions) dims[c.id] = c.dimensions;
      else if (c.type === 'select' && !c.id.startsWith('group:')) { sel ??= new Set(p.selected); if (c.selected) sel.add(c.id); else sel.delete(c.id); }
    }
    if (Object.keys(dims).length) setSizes((s) => ({ ...s, ...dims }));
    if (sel) {
      // When a member is deselected its group goes with it.
      const gone = new Set(p.network.nodes.filter((n) => n.groupId && p.selected.includes(n.id) && !sel.has(n.id)).map((n) => n.groupId));
      const added = [...sel].filter((id) => !p.selected.includes(id));
      p.select(withGroups([...sel].filter((id) => added.includes(id) || !gone.has(p.network.nodes.find((n) => n.id === id)?.groupId))), p.selectedEdges);
    }
    // Dragging one member carries the rest of its group along.
    for (const [id, to] of [...moved]) {
      const n = p.network.nodes.find((x) => x.id === id);
      if (n?.groupId) for (const m of p.network.nodes) if (m.groupId === n.groupId && !moved.has(m.id)) moved.set(m.id, { x: m.x + to.x - n.x, y: m.y + to.y - n.y });
    }
    if (moved.size) p.edit((n) => ({ ...n, nodes: n.nodes.map((x) => { const q = moved.get(x.id); return q && (q.x !== x.x || q.y !== x.y) ? { ...x, x: q.x, y: q.y } : x; }) }), 'move');
  }, [withGroups]);

  const onEdgesChange = useCallback((changes: EdgeChange<FloatingFlowEdge>[]) => {
    const p = useProject.getState(), sel = new Set(p.selectedEdges);
    for (const c of changes) if (c.type === 'select') { if (c.selected) sel.add(c.id); else sel.delete(c.id); }
    p.select(p.selected, [...sel]);
  }, []);

  const onConnect = useCallback((c: Connection) => {
    const r = useProject.getState().connect(c.source, c.target);
    if ('error' in r) { useUi.getState().toast('error', t(r.error)); return; }
    if (r.edge.kind !== 'rf') return;
    const m = managerFor(useProject.getState().network), rep = m.evaluate(m.nodes.get(c.source)!, m.nodes.get(c.target)!, r.edge.address);
    const reason = linkReason(rep);
    if (!rep.usable && reason) useUi.getState().toast('error', t('linkMade', { reason: t(reason) }));
  }, [t]);

  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData(DRAG_TYPE) as NodeKind;
    if (!CATALOG.some((c) => c.kind === kind)) return;
    e.preventDefault();
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const at = (v: number) => (useUi.getState().snap ? Math.round(v / GRID) * GRID : v);
    useProject.getState().addNode(kind, at(p.x - 92), at(p.y - 40));
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = () => {
      if (!useProject.getState().network.nodes.length) { void flow.setViewport({ x: 0, y: 0, zoom: 1 }); return; }
      const drawn = flow.getNodes();
      if (drawn.length && drawn.every((n) => n.measured?.width)) showAll(flow, 1);
      else timer = setTimeout(show, 30);
    };
    timer = setTimeout(show, 30);
    return () => clearTimeout(timer);
  }, [generation, flow]);

  const coverage = useMemo(() => {
    if (!ui.coverage) return [];
    const m = managerFor(network);
    return selected.map((id) => m.nodes.get(id)).filter((n): n is NetNode => !!n?.radio).slice(0, 5).map((n) => ({ n, r: m.coverageRadiusM(n) / network.environment.metersPerPixel }));
  }, [network, selected, ui.coverage]);

  return (
    <div className="relative size-full" data-testid="canvas" onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onDrop}>
      <ReactFlow<NetFlowNode | GroupFlowNode, FloatingFlowEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
        onNodeDragStop={() => useProject.getState().endGesture()} onSelectionDragStop={() => useProject.getState().endGesture()}
        onNodeDoubleClick={(_, n) => { if (n.type === 'net') ui.set({ dialog: { type: 'node', id: n.id } }); }}
        attributionPosition="bottom-left" connectionMode={ConnectionMode.Loose} connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }} snapToGrid={ui.snap} snapGrid={[GRID, GRID]} selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode={['Control', 'Meta', 'Shift']} selectionKeyCode="Shift" deleteKeyCode={null} zoomOnDoubleClick={false} minZoom={0.1} maxZoom={3} elevateNodesOnSelect={false}>
        {ui.grid && <Background variant={BackgroundVariant.Lines} gap={GRID * 2} color="color-mix(in srgb, var(--line) 55%, transparent)" />}
        {ui.minimap && network.nodes.length > 0 && <MiniMap pannable zoomable position="bottom-right" style={{ width: 160, height: 110 }} maskColor="color-mix(in srgb, var(--bg) 65%, transparent)" nodeColor={(n) => { const h = useSim.getState().nodes[n.id]?.health; return n.type === 'net' ? STATE_COLOR[h ?? 'idle'] : 'transparent'; }} />}
        <ViewportPortal>{coverage.map(({ n, r }) => <div key={n.id} className="absolute rounded-full border border-accent/60 bg-accent/5 pointer-events-none" style={{ left: n.x + 92 - r, top: n.y + 46 - r, width: 2 * r, height: 2 * r }} />)}</ViewportPortal>
        <AirLayer />
      </ReactFlow>
      <div className="absolute top-2.5 start-2.5 flex rounded border border-line bg-panel" role="toolbar">
        <IconButton label="+" onClick={() => void flow.zoomIn()}><ZoomIn size={16} /></IconButton><IconButton label="−" onClick={() => void flow.zoomOut()}><ZoomOut size={16} /></IconButton>
        <IconButton label={t('fit')} onClick={() => showAll(flow, 1.2, 200)}><Focus size={16} /></IconButton>
        <IconButton label={t('grid')} active={ui.grid} onClick={() => ui.set({ grid: !ui.grid })}><Grid3x3 size={16} /></IconButton><IconButton label={t('snap')} active={ui.snap} onClick={() => ui.set({ snap: !ui.snap })}><Magnet size={16} /></IconButton>
        <IconButton label={t('minimap')} active={ui.minimap} onClick={() => ui.set({ minimap: !ui.minimap })}><MapIcon size={16} /></IconButton><IconButton label={t('coverage')} active={ui.coverage} onClick={() => ui.set({ coverage: !ui.coverage })}><Radius size={16} /></IconButton>
        <IconButton label={t('showLinks')} active={ui.showLinks} onClick={() => ui.set({ showLinks: !ui.showLinks })}><Waypoints size={16} /></IconButton>
      </div>
      {!network.nodes.length && <div className="absolute inset-0 grid place-items-center pointer-events-none"><div className="text-center space-y-3 pointer-events-auto"><h2 className="text-lg font-semibold">{t('emptyTitle')}</h2><p className="text-muted">{t('emptyText')}</p><Button variant="primary" onClick={() => ui.set({ dialog: { type: 'scenarios' } })}>{t('scenarios')}</Button></div></div>}
    </div>
  );
}
