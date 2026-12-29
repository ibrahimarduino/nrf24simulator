import type { Environment, NetEdge, NetNode, Network, RadioConfig } from '../types/network';
import type { FailureReason } from '../types/simulation';
import { isBoard } from '../nodes/catalog';
import { SETTLING_US, airtimeUs, effectiveCrc, eirpDbm, frameBits, frequencyMhz, matchPipe, normalizeAddress, pipeAddress, sensitivityDbm, usesEnhancedFraming } from './RadioModel';
import { PropagationModel } from './PropagationModel';
import { marginDb, noiseFloorDbm, packetErrorRate } from './InterferenceModel';
import { isNodeValid } from './Validation';
import { textToBytes } from '../utils/bytes';

export interface PhysicalLink {
  distanceM: number; rssi: number; sensitivity: number;
  /** Margin over the 0.1 % BER point, noise only. */
  marginDb: number;
  /** Packet error rate of a full-size frame, noise only. */
  per: number;
  ok: boolean; reason: FailureReason | null;
}
export type LinkQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'none';
export interface LinkReport {
  from: string; to: string; address: string; pipe: number | null;
  physical: PhysicalLink;
  /** Every configuration mismatch; empty when the link is logically possible. */
  logical: FailureReason[];
  /** Problems on the acknowledgment path only. */
  ackIssue: FailureReason | null;
  quality: LinkQuality;
  /** Data can flow from → to. */
  usable: boolean;
  /** Data can flow and the sender will be told so (or needs no ACK). */
  reliable: boolean;
}

/** Frame-level settings that must agree before a receiver can decode a frame. */
export function framingIssues(tx: RadioConfig, rx: RadioConfig): FailureReason[] {
  const out: FailureReason[] = [];
  if (tx.channel !== rx.channel) out.push('CHANNEL_MISMATCH');
  if (tx.dataRate !== rx.dataRate) out.push('RATE_MISMATCH');
  if (tx.addressWidth !== rx.addressWidth) out.push('ADDRESS_WIDTH_MISMATCH');
  if (effectiveCrc(tx) !== effectiveCrc(rx)) out.push('CRC_MISMATCH');
  if (usesEnhancedFraming(tx) !== usesEnhancedFraming(rx)) out.push('FRAME_MISMATCH');
  if (tx.dynamicPayload !== rx.dynamicPayload) out.push('DPL_MISMATCH');
  else if (!tx.dynamicPayload && tx.payloadSize !== rx.payloadSize) out.push('PAYLOAD_SIZE_MISMATCH');
  return out;
}

export const isBroadcastAddress = (env: Environment, r: RadioConfig, address: string) =>
  normalizeAddress(address, r.addressWidth) === normalizeAddress(env.broadcastAddress, r.addressWidth);

/** The pipe other nodes should use by default. Pipe 0 is avoided because ACK reception borrows it. */
export function defaultPipe(r: RadioConfig): number | null {
  if (r.pipes[1].enabled) return 1;
  const i = r.pipes.findIndex((p) => p.enabled);
  return i < 0 ? null : i;
}

export function qualityOf(p: PhysicalLink): LinkQuality {
  if (!p.ok) return 'none';
  return p.marginDb >= 20 ? 'excellent' : p.marginDb >= 10 ? 'good' : p.marginDb >= 4 ? 'fair' : 'poor';
}

/** Answers "who can talk to whom, and why not". The engine and the UI share this one implementation. */
export class NetworkManager {
  readonly nodes: Map<string, NetNode>;
  readonly propagation: PropagationModel;
  constructor(readonly network: Network, propagation?: PropagationModel) {
    this.nodes = new Map(network.nodes.map((n) => [n.id, n]));
    this.propagation = propagation ?? new PropagationModel(network.environment);
  }

  radios(): NetNode[] { return this.network.nodes.filter((n) => n.radio); }

  rssi(tx: NetNode, rx: NetNode, channel = tx.radio!.channel): number {
    return eirpDbm(tx) + (rx.hardware?.antennaGainDbi ?? 0) - this.propagation.pathLossDb(tx, rx, frequencyMhz(channel));
  }

  physical(tx: NetNode, rx: NetNode): PhysicalLink {
    const rate = tx.radio!.dataRate;
    const sensitivity = sensitivityDbm(rate, rx.hardware!.moduleType);
    const rssi = this.rssi(tx, rx);
    const margin = marginDb(rssi, noiseFloorDbm(rate, sensitivity, this.network.environment), 0, rate);
    const per = packetErrorRate(margin, frameBits(tx.radio!, tx.radio!.payloadSize));
    const ok = per < 0.9;
    return {
      distanceM: this.propagation.distanceM(tx, rx), rssi, sensitivity, marginDb: margin, per, ok,
      reason: ok ? (per > 0.1 ? 'WEAK_SIGNAL' : null) : 'OUT_OF_RANGE',
    };
  }

  /** Addresses a node may write to: its TX address plus one per RF link. */
  txAddresses(node: NetNode): string[] {
    const links = this.network.edges.filter((e) => e.kind === 'rf' && e.source === node.id && e.address).map((e) => e.address!);
    return [...new Set([...links, node.radio!.txAddress])];
  }

  evaluate(tx: NetNode, rx: NetNode, address?: string): LinkReport {
    const candidates = address ? [address] : this.txAddresses(tx);
    const used = candidates.find((a) => matchPipe(rx.radio!, a) !== null) ?? candidates[0];
    const pipe = matchPipe(rx.radio!, used);
    const logical: FailureReason[] = [];
    if (!tx.powered || !rx.powered) logical.push('POWERED_OFF');
    if (!isNodeValid(tx) || !isNodeValid(rx)) logical.push('INVALID_CONFIG');
    logical.push(...framingIssues(tx.radio!, rx.radio!));
    if (pipe === null) logical.push('ADDRESS_MISMATCH');
    if (rx.radio!.mode === 'TX' && !this.scriptOf(rx)) logical.push('NOT_LISTENING');
    const physical = this.physical(tx, rx);
    let ackIssue: FailureReason | null = null;
    if (tx.radio!.autoAck) {
      const ackLen = rx.radio!.ackPayload ? textToBytes(rx.hardware!.ackPayloadText).length : 0;
      const back = this.physical(rx, tx);
      if (!rx.radio!.autoAck) ackIssue = 'NO_ACK_SENT';
      else if (SETTLING_US + airtimeUs(tx.radio!, ackLen) > tx.radio!.ard) ackIssue = 'ACK_TOO_LONG';
      else if (!back.ok) ackIssue = 'ACK_LOST';
    }
    const usable = physical.ok && logical.length === 0;
    return { from: tx.id, to: rx.id, address: normalizeAddress(used, tx.radio!.addressWidth), pipe, physical, logical, ackIssue, quality: qualityOf(physical), usable, reliable: usable && !ackIssue };
  }

  /** Reports for all ordered pairs of radios. */
  evaluateAll(): LinkReport[] {
    const rs = this.radios();
    return rs.flatMap((a) => rs.filter((b) => b !== a).map((b) => this.evaluate(a, b)));
  }

  /** Radius at which the mean received power reaches the module's own sensitivity (no shadowing). */
  coverageRadiusM(node: NetNode): number {
    const s = sensitivityDbm(node.radio!.dataRate, node.hardware!.moduleType);
    return this.propagation.rangeForBudgetM(eirpDbm(node) + node.hardware!.antennaGainDbi - s - this.network.environment.noiseRiseDb, frequencyMhz(node.radio!.channel));
  }

  /** Nodes that share a reachable pipe address on the same channel and rate. */
  addressConflicts(): { address: string; nodeIds: string[] }[] {
    const seen = new Map<string, Set<string>>();
    for (const n of this.radios()) {
      n.radio!.pipes.forEach((p, i) => {
        if (!p.enabled || n.radio!.mode === 'TX') return;
        const key = `${n.radio!.channel}|${n.radio!.dataRate}|${pipeAddress(n.radio!, i)}`;
        (seen.get(key) ?? seen.set(key, new Set()).get(key)!).add(n.id);
      });
    }
    return [...seen].filter(([, s]) => s.size > 1).map(([k, s]) => ({ address: k.split('|')[2], nodeIds: [...s] }));
  }

  /** Node ids joined to this one by a wire. */
  wired(id: string): NetNode[] {
    return this.network.edges.filter((e) => e.kind === 'wire' && (e.source === id || e.target === id))
      .map((e) => this.nodes.get(e.source === id ? e.target : e.source)).filter((n): n is NetNode => !!n);
  }
  boardOf(radioId: string): NetNode | undefined { return this.wired(radioId).find((n) => isBoard(n.kind)); }
  /** Peripherals attached directly or through the radio's board. */
  peripheralsOf(radioId: string): NetNode[] {
    const board = this.boardOf(radioId);
    const all = [...this.wired(radioId), ...(board ? this.wired(board.id) : [])];
    return [...new Set(all)].filter((n) => !n.radio && !isBoard(n.kind));
  }
  /** The script in charge of a radio: its board's first, then its own. */
  scriptOf(radio: NetNode): { owner: NetNode; source: string; loopIntervalMs: number } | null {
    for (const n of [this.boardOf(radio.id), radio]) if (n?.script?.enabled && n.powered) return { owner: n, ...n.script };
    return null;
  }

  /** Resolves "NODE2", "2" or a node name. */
  findByName(ref: string): NetNode | undefined {
    const s = ref.trim().toLowerCase();
    return this.radios().find((n) => n.name.toLowerCase() === s || n.id === ref) ?? this.radios().find((n) => `node${n.nodeId}` === s || String(n.nodeId) === s);
  }
}

/** Whether two nodes may be joined, and how. */
export function edgeKindFor(network: Network, a: NetNode, b: NetNode): NetEdge['kind'] | { error: string } {
  if (a.id === b.id) return { error: 'EDGE_SELF' };
  if (a.radio && b.radio) return 'rf';
  if (a.kind === 'analyzer' || b.kind === 'analyzer') return { error: 'EDGE_ANALYZER' };
  if (isBoard(a.kind) && isBoard(b.kind)) return { error: 'EDGE_BOARDS' };
  const isHost = (n: NetNode) => !!n.radio || isBoard(n.kind);
  if (!isHost(a) && !isHost(b)) return { error: 'EDGE_PERIPHERALS' };
  const m = new NetworkManager(network);
  if ((a.radio || b.radio) && (isBoard(a.kind) || isBoard(b.kind))) {
    const [radio, board] = a.radio ? [a, b] : [b, a];
    if (m.boardOf(radio.id) || m.wired(board.id).some((n) => n.radio)) return { error: 'EDGE_ONE_RADIO' };
  }
  return 'wire';
}
