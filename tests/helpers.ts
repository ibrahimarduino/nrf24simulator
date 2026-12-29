import { createNode, emptyNetwork } from '../src/nodes/catalog';
import { SimulationEngine, type EngineOptions } from '../src/simulation/SimulationEngine';
import type { Environment, NetNode, Network, RadioConfig } from '../src/types/network';
import type { PacketRecord } from '../src/types/simulation';

/** Two nodes `d` metres apart in a quiet environment without random effects. */
export function pair(d = 10, o: { tx?: Partial<RadioConfig>; rx?: Partial<RadioConfig>; env?: Partial<Environment> } = {}): { net: Network; tx: NetNode; rx: NetNode } {
  const net = emptyNetwork();
  Object.assign(net.environment, { pathLossExponent: 3, shadowingSigmaDb: 0, fadingSigmaDb: 0, metersPerPixel: 1 }, o.env);
  const tx = createNode('transmitter', 1, 0, 0, 'tx'), rx = createNode('receiver', 2, d, 0, 'rx');
  tx.generator!.enabled = false;
  Object.assign(tx.radio!, o.tx); Object.assign(rx.radio!, o.rx);
  tx.radio!.txAddress = rx.radio!.pipes[1].address;
  net.nodes.push(tx, rx);
  return { net, tx, rx };
}
export function engineFor(net: Network, options?: EngineOptions) { const e = new SimulationEngine(net, options); e.start(); e.runUntil(1000); return e; }
/** Sends one packet and runs until it completes. */
export function sendOne(e: SimulationEngine, payload = [1, 2, 3], noAck = false): PacketRecord {
  const before = Math.max(0, ...e.packets.packets.keys());
  const err = e.send({ sourceId: 'tx', target: { type: 'node', nodeId: 'rx', pipe: 1 }, payload, noAck });
  if (err) throw new Error(err);
  const p = e.packets.packets.get(before + 1)!;
  while (p.completedUs === null && e.step());
  return p;
}
/** Bookkeeping that must hold after any run. */
export function checkInvariants(e: SimulationEngine): string[] {
  const t = e.packets.totals, bad: string[] = [];
  const pending = [...e.packets.packets.values()].filter((p) => p.completedUs === null).length;
  if (t.delivered + t.lost !== t.completed) bad.push('delivered + lost != completed');
  if (t.success + t.failed !== t.completed) bad.push('success + failed != completed');
  const states = e.nodeStates();
  if (states.reduce((s, n) => s + n.sent, 0) !== t.completed) bad.push('node sent != completed');
  if (states.reduce((s, n) => s + n.retransmissions, 0) !== t.retransmissions) bad.push('retransmissions differ');
  if (pending > e.radios.size * 3) bad.push('more pending packets than FIFO slots');
  for (const p of e.packets.packets.values()) {
    if (p.completedUs === null) continue;
    if (p.attempts.length > 16) bad.push(`#${p.id} too many attempts`);
    if ((p.status === 'LOST') !== (p.deliveredUs === null)) bad.push(`#${p.id} status/delivery mismatch`);
    if (p.status === 'LOST' && !p.failure) bad.push(`#${p.id} lost without a reason`);
    if (p.deliveredUs !== null && p.deliveredUs <= p.createdUs) bad.push(`#${p.id} delivered before it was sent`);
  }
  return bad;
}
