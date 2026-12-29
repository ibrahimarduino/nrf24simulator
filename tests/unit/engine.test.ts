import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/catalog';
import { NetworkManager, edgeKindFor } from '../../src/simulation/NetworkManager';
import { pipeAddress } from '../../src/simulation/RadioModel';
import type { RadioConfig } from '../../src/types/network';
import type { FailureReason } from '../../src/types/simulation';
import { checkInvariants, engineFor, pair, sendOne } from '../helpers';

describe('delivery', () => {
  it('delivers and acknowledges with the expected timing', () => {
    const e = engineFor(pair().net), p = sendOne(e);
    expect(p).toMatchObject({ status: 'ACKED', ack: 'RECEIVED', retries: 0, failure: null, pipe: 1 });
    // SPI (4 bytes at 8 MHz) + 130 µs settling + 97 bits at 1 Mbps
    expect(p.deliveredUs! - p.createdUs).toBeCloseTo(4 + 130 + 97, 3);
    // … then 130 µs turnaround + 73-bit ACK
    expect(p.completedUs! - p.deliveredUs!).toBeCloseTo(130 + 73, 3);
  });
  it('sends without ACK when asked', () => {
    const p = sendOne(engineFor(pair().net), [1], true);
    expect(p).toMatchObject({ status: 'DELIVERED', ack: 'NOT_REQUESTED' }); expect(p.attempts).toHaveLength(1);
  });
  it('pads static payloads to the configured size', () => {
    const cfg = { dynamicPayload: false, payloadSize: 8 };
    expect(sendOne(engineFor(pair(10, { tx: cfg, rx: cfg }).net), [7]).payload).toEqual([7, 0, 0, 0, 0, 0, 0, 0]);
  });
  it('returns ACK payloads', () => {
    const { net, rx } = pair(10, { tx: { ackPayload: true }, rx: { ackPayload: true } });
    rx.hardware!.ackPayloadText = 'ok';
    expect(sendOne(engineFor(net)).ackPayload).toEqual([111, 107]);
  });
  it('refuses empty and oversized payloads', () => {
    const e = engineFor(pair().net);
    const send = (n: number) => e.send({ sourceId: 'tx', target: { type: 'node', nodeId: 'rx', pipe: 1 }, payload: new Array(n).fill(1), noAck: false });
    expect(send(33)).toBe('PAYLOAD_SIZE'); expect(send(0)).toBe('PAYLOAD_SIZE'); expect(send(32)).toBeNull();
  });
  it('holds three packets in the TX FIFO', () => {
    const e = engineFor(pair().net);
    const r = Array.from({ length: 4 }, () => e.send({ sourceId: 'tx', target: { type: 'node', nodeId: 'rx', pipe: 1 }, payload: [1], noAck: false }));
    expect(r).toEqual([null, null, null, 'TX_FIFO_FULL']);
  });
});

describe('compatibility', () => {
  const cases: [string, Partial<RadioConfig>, FailureReason][] = [
    ['channel', { channel: 77 }, 'CHANNEL_MISMATCH'],
    ['data rate', { dataRate: '2M' }, 'RATE_MISMATCH'],
    ['address width', { addressWidth: 4 }, 'ADDRESS_WIDTH_MISMATCH'],
    ['CRC', { crc: 8 }, 'CRC_MISMATCH'],
    ['dynamic payload', { dynamicPayload: false }, 'DPL_MISMATCH'],
  ];
  it.each(cases)('does not communicate with a different %s', (_n, rx, reason) => {
    const { net } = pair(10, { rx, tx: { arc: 2 } });
    const p = sendOne(engineFor(net));
    expect(p).toMatchObject({ status: 'LOST', failure: reason, ack: 'TIMEOUT', retries: 2 });
    const m = new NetworkManager(net);
    expect(m.evaluate(m.nodes.get('tx')!, m.nodes.get('rx')!).logical).toContain(reason);
  });
  it('detects static size and framing differences', () => {
    const s = { dynamicPayload: false };
    expect(sendOne(engineFor(pair(10, { tx: { ...s, payloadSize: 8, arc: 0 }, rx: { ...s, payloadSize: 9 } }).net)).failure).toBe('PAYLOAD_SIZE_MISMATCH');
    expect(sendOne(engineFor(pair(10, { tx: { ...s, arc: 0 }, rx: { ...s, autoAck: false, arc: 0 } }).net)).failure).toBe('FRAME_MISMATCH');
  });
  it('requires the right address even when the signal is strong', () => {
    const e = engineFor(pair(10, { tx: { arc: 1 } }).net);
    expect(e.send({ sourceId: 'tx', target: { type: 'address', address: 'DEADBEEF01' }, payload: [1], noAck: false })).toBeNull();
    e.stepPacket();
    expect(e.packets.packets.get(1)).toMatchObject({ status: 'LOST', failure: 'NO_TARGET', destId: null });
  });
  it('separates physical from logical links', () => {
    const { net, tx, rx } = pair(10, { rx: { channel: 1 } });
    const r = new NetworkManager(net).evaluate(tx, rx);
    expect(r.physical.ok).toBe(true); expect(r.usable).toBe(false);
  });
});

describe('acknowledgment and retransmission', () => {
  it('reports delivery without ACK when the receiver does not acknowledge', () => {
    const s = { dynamicPayload: false, arc: 2 };
    const e = engineFor(pair(10, { tx: s, rx: { ...s, autoAck: false } }).net), p = sendOne(e);
    expect(p).toMatchObject({ status: 'DELIVERED_NO_ACK', failure: 'NO_ACK_SENT', retries: 2 });
    expect(p.receptions.map((r) => r.duplicate)).toEqual([false, true, true]);
    expect(e.packets.totals).toMatchObject({ delivered: 1, success: 0, failed: 1 });
  });
  it('times out when ARD is shorter than the ACK', () => {
    expect(sendOne(engineFor(pair(10, { tx: { dataRate: '250K', ard: 250, arc: 1 }, rx: { dataRate: '250K' } }).net))).toMatchObject({ status: 'DELIVERED_NO_ACK', failure: 'ACK_TOO_LONG' });
  });
  it('spaces attempts by ARD plus settling', () => {
    const p = sendOne(engineFor(pair(10, { rx: { channel: 1 }, tx: { arc: 3, ard: 750 } }).net));
    expect(p.attempts).toHaveLength(4);
    expect(p.attempts[1].startUs - p.attempts[0].endUs).toBeCloseTo(750 + 130, 3);
  });
  it('recovers imposed loss through retries', () => {
    const run = (arc: number) => {
      const e = engineFor(pair(10, { tx: { arc }, env: { forcedLossPct: 30 } }).net);
      for (let i = 0; i < 1500; i++) sendOne(e, [i & 255, i >> 8]);
      return e.packets.totals;
    };
    const none = run(0), many = run(15);
    // Success needs both data and ACK: 0.7 × 0.7
    expect(none.success / none.completed).toBeGreaterThan(0.45); expect(none.success / none.completed).toBeLessThan(0.53);
    expect(none.delivered / none.completed).toBeCloseTo(0.7, 1);
    expect(many.success / many.completed).toBeGreaterThan(0.995);
  });
});

describe('physical layer', () => {
  it('loses packets with distance', () => {
    expect(sendOne(engineFor(pair(20).net)).status).toBe('ACKED');
    expect(sendOne(engineFor(pair(100, { tx: { arc: 1 } }).net))).toMatchObject({ status: 'LOST', failure: 'OUT_OF_RANGE' });
  });
  it('extends range with PA/LNA', () => {
    const { net, tx, rx } = pair(100);
    for (const n of [tx, rx]) { n.hardware!.moduleType = 'nRF24L01+PA/LNA'; n.kind = 'nrf24l01p_pa'; }
    expect(sendOne(engineFor(net)).status).toBe('ACKED');
  });
  function collisionNet(offset: number) {
    const { net, tx, rx } = pair(10);
    const other = createNode('transmitter', 3, 0, 10, 'jam');
    other.generator!.enabled = false;
    Object.assign(other.radio!, { channel: 76 + offset });
    net.nodes.push(other);
    for (const n of [tx, other]) Object.assign(n.radio!, { arc: 0 });
    const e = engineFor(net);
    e.send({ sourceId: 'jam', target: { type: 'address', address: 'DEADBEEF01' }, payload: new Array(32).fill(1), noAck: true });
    return { p: sendOne(e, [1, 2, 3]), rx };
  }
  it('makes simultaneous co-channel frames collide', () => { expect(collisionNet(0).p).toMatchObject({ status: 'LOST', failure: 'COLLISION' }); });
  it('tolerates simultaneous frames on distant channels', () => { expect(collisionNet(5).p.status).toBe('ACKED'); });
  it('delivers corrupted payloads when CRC is off', () => {
    const s = { autoAck: false, dynamicPayload: false, arc: 0, crc: 0 as const };
    const e = engineFor(pair(31, { tx: s, rx: s }).net);
    for (let i = 0; i < 200; i++) sendOne(e, [1]);
    expect([...e.packets.packets.values()].some((p) => p.receptions.some((r) => r.corrupted))).toBe(true);
  });
  it('is half duplex: two nodes sending at once miss each other', () => {
    const { net, tx, rx } = pair(10);
    rx.radio!.mode = 'TRX'; tx.radio!.mode = 'TRX'; tx.radio!.arc = rx.radio!.arc = 0;
    const e = engineFor(net);
    e.send({ sourceId: 'rx', target: { type: 'node', nodeId: 'tx', pipe: 1 }, payload: [1], noAck: false });
    expect(sendOne(e)).toBeDefined();
    e.runUntil(e.now + 10_000);
    expect([...e.packets.packets.values()].map((p) => p.failure)).toEqual(['HALF_DUPLEX', 'HALF_DUPLEX']);
  });
});

describe('network behaviour', () => {
  it('exposes an address conflict as delivery to the wrong node', () => {
    const { net, rx } = pair(10);
    const twin = createNode('receiver', 3, 0, 10, 'twin');
    twin.radio!.pipes[1] = { ...rx.radio!.pipes[1] };
    rx.powered = false; net.nodes.push(twin);
    expect(new NetworkManager(net).addressConflicts()[0].nodeIds).toEqual(['rx', 'twin']);
    expect(sendOne(engineFor(net))).toMatchObject({ status: 'LOST', ack: 'RECEIVED', failure: 'WRONG_RECEIVER' });
  });
  it('handles power loss and recovery', () => {
    const e = engineFor(pair(10, { tx: { arc: 1 } }).net);
    e.setPower('rx', false); expect(sendOne(e).failure).toBe('POWERED_OFF');
    expect(e.nodeStates().find((n) => n.id === 'tx')!.health).toBe('disconnected');
    e.setPower('rx', true); e.runUntil(e.now + 500); expect(sendOne(e).status).toBe('ACKED');
  });
  it('broadcasts to every opted-in node', () => {
    const { net } = pair(10);
    const c = createNode('receiver', 3, 0, 10, 'c'), d = createNode('receiver', 4, 5, 5, 'd');
    d.hardware!.acceptBroadcast = false; net.nodes.push(c, d);
    const e = engineFor(net);
    e.send({ sourceId: 'tx', target: { type: 'broadcast' }, payload: [9], noAck: true }); e.stepPacket();
    expect(e.packets.packets.get(1)!.receptions.map((r) => r.nodeId)).toEqual(['rx', 'c']);
  });
  it('addresses individual pipes', () => {
    const { net, rx } = pair(10);
    rx.radio!.pipes[4].enabled = true;
    const e = engineFor(net);
    e.send({ sourceId: 'tx', target: { type: 'node', nodeId: 'rx', pipe: 4 }, payload: [1], noAck: false }); e.stepPacket();
    expect(e.packets.packets.get(1)).toMatchObject({ status: 'ACKED', pipe: 4, address: pipeAddress(rx.radio!, 4) });
  });
  it('applies edits while running', () => {
    const { net } = pair(10, { tx: { arc: 0 } });
    const e = engineFor(net);
    const edit = structuredClone(net); edit.nodes[1].radio!.channel = 5;
    e.update(edit); e.runUntil(e.now + 500);
    expect(sendOne(e).failure).toBe('CHANNEL_MISMATCH');
    e.update(net); e.runUntil(e.now + 500);
    expect(sendOne(e).status).toBe('ACKED');
  });
  it('repeats exactly with the same seed and differs with another', () => {
    const run = (seed: number) => {
      const { net, tx } = pair(28, { env: { fadingSigmaDb: 3, seed } });
      Object.assign(tx.generator!, { enabled: true, intervalMs: 20 });
      const e = engineFor(net); e.runUntil(5e6);
      expect(checkInvariants(e)).toEqual([]);
      return JSON.stringify([...e.packets.packets.values()]);
    };
    expect(run(1)).toBe(run(1)); expect(run(1)).not.toBe(run(2));
  });
  it('restricts wiring', () => {
    const { net, tx, rx } = pair();
    const uno = createNode('arduino_uno', 5, 0, 0, 'uno'), s = createNode('sensor', 6, 0, 0, 's'), a = createNode('actuator', 7, 0, 0, 'a');
    net.nodes.push(uno, s, a);
    expect(edgeKindFor(net, tx, rx)).toBe('rf'); expect(edgeKindFor(net, uno, tx)).toBe('wire');
    expect(edgeKindFor(net, s, a)).toEqual({ error: 'EDGE_PERIPHERALS' });
    net.edges.push({ id: 'e', kind: 'wire', source: 'uno', target: 'tx' });
    expect(edgeKindFor(net, uno, rx)).toEqual({ error: 'EDGE_ONE_RADIO' });
  });
});
