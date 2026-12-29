import { create } from 'zustand';
import type { NetEdge, NetNode, Network, NodeKind } from '../types/network';
import { addressForNode, createNode, emptyNetwork } from '../nodes/catalog';
import { NetworkManager, defaultPipe, edgeKindFor } from '../simulation/NetworkManager';
import { pipeAddress } from '../simulation/RadioModel';

const HISTORY = 100;
export const uid = () => crypto.randomUUID().slice(0, 8);

interface ProjectState {
  id: number | null; name: string; network: Network; dirty: boolean;
  /** Increases whenever a different project is loaded. */
  generation: number;
  past: Network[]; future: Network[]; lastKey: string | null;
  selected: string[]; selectedEdges: string[]; clipboard: { nodes: NetNode[]; edges: NetEdge[] } | null;
  load(id: number | null, name: string, network: Network, dirty?: boolean): void;
  markSaved(id: number, name: string, network: Network): void;
  rename(name: string): void;
  /** Applies an edit. Consecutive edits with the same key form one undo step. */
  edit(change: (n: Network) => Network, key?: string): void;
  endGesture(): void;
  undo(): void; redo(): void;
  select(nodes: string[], edges?: string[]): void;
  addNode(kind: NodeKind, x: number, y: number): string;
  updateNode(id: string, patch: Partial<NetNode>, key?: string): void;
  connect(source: string, target: string): { error: string } | { edge: NetEdge };
  updateEdge(id: string, patch: Partial<NetEdge>): void;
  removeSelected(): void;
  copy(): void; paste(): void;
  group(name: string): void; ungroup(): void;
}

function nextNodeId(nodes: NetNode[], taken: number[] = []): number {
  const used = new Set([...nodes.map((n) => n.nodeId), ...taken]);
  let i = 1;
  while (used.has(i)) i++;
  return i;
}
const pruneGroups = (n: Network): Network => ({ ...n, groups: n.groups.filter((g) => n.nodes.some((x) => x.groupId === g.id)) });

/** First enabled pipe no other link uses, so several senders can share a gateway. */
function freePipe(net: Network, target: NetNode): number {
  const used = new Set(net.edges.filter((e) => e.kind === 'rf' && e.target === target.id).map((e) => e.pipe));
  const free = target.radio!.pipes.findIndex((p, i) => i > 0 && p.enabled && !used.has(i));
  return free > 0 ? free : defaultPipe(target.radio!) ?? 1;
}

export const useProject = create<ProjectState>((set, get) => ({
  id: null, name: '', network: emptyNetwork(), dirty: false, generation: 0, past: [], future: [], lastKey: null, selected: [], selectedEdges: [], clipboard: null,

  load: (id, name, network, dirty = false) => set((s) => ({ id, name, network, dirty, generation: s.generation + 1, past: [], future: [], lastKey: null, selected: [], selectedEdges: [] })),
  // Edits made while the save was in progress keep the project dirty.
  markSaved: (id, name, network) => set((s) => ({ id, name, dirty: s.network !== network })),
  rename: (name) => set({ name, dirty: true }),

  edit: (change, key) => set((s) => {
    const network = change(s.network);
    if (network === s.network) return s;
    const merge = key !== undefined && key === s.lastKey;
    return { network, dirty: true, lastKey: key ?? null, future: [], past: merge ? s.past : [...s.past.slice(-HISTORY + 1), s.network] };
  }),
  endGesture: () => set({ lastKey: null }),
  undo: () => set((s) => (s.past.length ? { network: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.network, ...s.future], dirty: true, lastKey: null } : s)),
  redo: () => set((s) => (s.future.length ? { network: s.future[0], future: s.future.slice(1), past: [...s.past, s.network], dirty: true, lastKey: null } : s)),

  select: (selected, selectedEdges = []) => set({ selected, selectedEdges }),

  addNode: (kind, x, y) => {
    const node = createNode(kind, nextNodeId(get().network.nodes), Math.round(x), Math.round(y), uid());
    get().edit((n) => ({ ...n, nodes: [...n.nodes, node] }));
    set({ selected: [node.id], selectedEdges: [] });
    return node.id;
  },
  updateNode: (id, patch, key) => get().edit((n) => ({ ...n, nodes: n.nodes.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), key),

  connect: (source, target) => {
    const { network } = get();
    const a = network.nodes.find((n) => n.id === source), b = network.nodes.find((n) => n.id === target);
    if (!a || !b) return { error: 'EDGE_SELF' };
    const kind = edgeKindFor(network, a, b);
    if (typeof kind === 'object') return kind;
    if (network.edges.some((e) => (e.source === source && e.target === target) || (kind === 'wire' && e.source === target && e.target === source))) return { error: 'EDGE_EXISTS' };
    const edge: NetEdge = { id: uid(), kind, source, target };
    if (kind === 'rf') { edge.pipe = freePipe(network, b); edge.address = pipeAddress(b.radio!, edge.pipe); }
    get().edit((n) => ({ ...n, edges: [...n.edges, edge] }));
    return { edge };
  },
  updateEdge: (id, patch) => get().edit((n) => ({ ...n, edges: n.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),

  removeSelected: () => {
    const nodes = new Set(get().selected), edges = new Set(get().selectedEdges);
    if (!nodes.size && !edges.size) return;
    get().edit((n) => pruneGroups({
      ...n, nodes: n.nodes.filter((x) => !nodes.has(x.id)), timeline: n.timeline.filter((t) => !nodes.has(t.nodeId)),
      edges: n.edges.filter((e) => !edges.has(e.id) && !nodes.has(e.source) && !nodes.has(e.target)),
    }));
    set({ selected: [], selectedEdges: [] });
  },

  copy: () => {
    const { selected, network } = get();
    const ids = new Set(selected);
    if (ids.size) set({ clipboard: { nodes: network.nodes.filter((n) => ids.has(n.id)), edges: network.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) } });
  },
  paste: () => {
    const { clipboard, network } = get();
    if (!clipboard) return;
    const map = new Map<string, NetNode>(), taken: number[] = [];
    for (const n of clipboard.nodes) {
      const nodeId = nextNodeId(network.nodes, taken);
      taken.push(nodeId);
      const c: NetNode = { ...structuredClone(n), id: uid(), nodeId, name: `${n.name.replace(/_?\d+$/, '')}_${nodeId}`, x: n.x + 40, y: n.y + 40, groupId: undefined };
      // A copy with the same pipe address would answer for the original.
      if (c.radio) c.radio.pipes[1].address = addressForNode(nodeId);
      map.set(n.id, c);
    }
    const edges = clipboard.edges.map((e) => {
      const t = map.get(e.target)!;
      return { ...e, id: uid(), source: map.get(e.source)!.id, target: t.id, address: e.kind === 'rf' ? pipeAddress(t.radio!, e.pipe ?? 1) : undefined };
    });
    const nodes = [...map.values()];
    get().edit((n) => ({ ...n, nodes: [...n.nodes, ...nodes], edges: [...n.edges, ...edges] }));
    set({ selected: nodes.map((n) => n.id), selectedEdges: [], clipboard: { ...clipboard, nodes: clipboard.nodes.map((n) => ({ ...n, x: n.x + 40, y: n.y + 40 })) } });
  },

  group: (name) => {
    const ids = new Set(get().selected);
    if (ids.size < 2) return;
    const g = { id: uid(), name };
    get().edit((n) => pruneGroups({ ...n, groups: [...n.groups, g], nodes: n.nodes.map((x) => (ids.has(x.id) ? { ...x, groupId: g.id } : x)) }));
  },
  ungroup: () => {
    const ids = new Set(get().selected);
    const groups = new Set(get().network.nodes.filter((n) => ids.has(n.id) && n.groupId).map((n) => n.groupId));
    if (groups.size) get().edit((n) => pruneGroups({ ...n, nodes: n.nodes.map((x) => (groups.has(x.groupId) ? { ...x, groupId: undefined } : x)) }));
  },
}));

const managers = new WeakMap<Network, NetworkManager>();
/** Link evaluator for a network; the same code the engine uses. */
export function managerFor(n: Network): NetworkManager {
  let m = managers.get(n);
  if (!m) managers.set(n, (m = new NetworkManager(n)));
  return m;
}
export const nodeName = (id: string | null) => useProject.getState().network.nodes.find((n) => n.id === id)?.name ?? null;
