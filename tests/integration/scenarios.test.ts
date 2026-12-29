import { describe, expect, it } from 'vitest';
import { SCENARIOS, buildDemoProject } from '../../scenarios';
import { SimulationEngine } from '../../src/simulation/SimulationEngine';
import { createScriptRuntime } from '../../src/simulation/scripting/QuickJsRuntime';
import { validateNetwork } from '../../src/simulation/Validation';
import { checkInvariants } from '../helpers';

const net = (id: string) => SCENARIOS.find((s) => s.id === id)!.build();
function run(id: string, seconds = 10) {
  const n = net(id), e = new SimulationEngine(n);
  e.start(); e.runUntil(seconds * 1e6);
  const packets = [...e.packets.packets.values()].filter((p) => p.completedUs !== null);
  const id2 = (name: string) => n.nodes.find((x) => x.name === name)!.id;
  const to = (name: string) => packets.filter((p) => p.destId === id2(name));
  const rate = (name: string) => to(name).filter((p) => p.status === 'ACKED').length / to(name).length;
  return { e, t: e.packets.totals, packets, to, rate };
}

describe('scenarios', () => {
  it.each(SCENARIOS.map((s) => s.id))('%s is valid, produces traffic and keeps consistent books', (id) => {
    expect(validateNetwork(net(id)).filter((i) => i.severity === 'error')).toEqual([]);
    const { e, t } = run(id, 4);
    expect(t.completed).toBeGreaterThan(0); expect(t.delivered).toBeGreaterThan(0);
    expect(checkInvariants(e)).toEqual([]);
  });
  it('range: near receivers work, far ones do not', () => {
    const r = run('range', 20);
    expect(r.rate('RX_5m')).toBeGreaterThan(0.98); expect(r.rate('RX_20m')).toBe(0);
    expect(r.to('RX_20m')[0].failure).toBe('OUT_OF_RANGE');
  });
  it('packet-loss: matches the imposed loss', () => {
    const { t } = run('packet-loss', 100);
    expect(t.lost / t.completed).toBeGreaterThan(0.26); expect(t.lost / t.completed).toBeLessThan(0.34);
  });
  it('congestion: collisions appear and fewer senders cause fewer', () => {
    const full = run('congestion', 5);
    expect(full.t.collisions).toBeGreaterThan(20);
    const n = net('congestion'); n.nodes.slice(3).forEach((x) => { x.powered = false; });
    const e = new SimulationEngine(n); e.start(); e.runUntil(5e6);
    expect(e.packets.totals.collisions / e.packets.totals.attempts).toBeLessThan(full.t.collisions / full.t.attempts);
  });
  it('collisions agree with unslotted ALOHA theory, exp(-2G)', () => {
    for (const ms of [40, 10]) {
      const n = net('congestion');
      for (const x of n.nodes) {
        Object.assign(x.radio!, { autoAck: false, dynamicPayload: false, payloadSize: 24, arc: 0 });
        if (x.generator?.enabled) Object.assign(x.generator, { intervalMs: ms, trigger: 'random' });
      }
      const e = new SimulationEngine(n); e.start(); e.runUntil(60e6);
      const theory = Math.exp((-2 * 6 * 1.024) / ms), measured = e.packets.totals.delivered / e.packets.totals.completed;
      // Very short overlaps can be survived, so the model sits slightly above the all-or-nothing theory.
      expect(measured).toBeGreaterThan(theory - 0.02); expect(measured).toBeLessThan(theory + 0.09);
    }
  });
  it('channel and address mismatch: only the matching receiver works', () => {
    const c = run('channel-mismatch'); expect(c.rate('RX_CH76')).toBe(1); expect(c.rate('RX_CH90')).toBe(0);
    expect(c.to('RX_CH90')[0].failure).toBe('CHANNEL_MISMATCH');
    const a = run('address-mismatch'); expect(a.rate('RX_OK')).toBe(1); expect(a.to('RX_WRONG')[0].failure).toBe('ADDRESS_MISMATCH');
  });
  it('auto-ack: three behaviours', () => {
    const r = run('auto-ack');
    expect(r.to('RX_ACKPL')[0].ackPayload).not.toBeNull();
    expect(r.to('RX_SILENT').every((p) => p.status === 'DELIVERED_NO_ACK')).toBe(true);
    expect(r.to('RX_NOACK').every((p) => p.status === 'DELIVERED')).toBe(true);
  });
  it('auto-retransmit: retries recover the loss', () => {
    const r = run('auto-retransmit', 60);
    expect(r.rate('RX_ARC0')).toBeLessThan(0.45); expect(r.rate('RX_ARC15')).toBeGreaterThan(0.98);
  });
  it('node failure and reconnection follow the timeline', () => {
    const f = run('node-failure'), late = f.to('RX1').filter((p) => p.createdUs > 5e6);
    expect(late.length).toBeGreaterThan(5); expect(late.every((p) => p.failure === 'POWERED_OFF')).toBe(true);
    const r = run('reconnect', 12);
    expect(r.packets.filter((p) => p.createdUs > 4.1e6 && p.createdUs < 7.9e6).every((p) => p.status === 'LOST')).toBe(true);
    expect(r.packets.filter((p) => p.createdUs > 8.1e6).every((p) => p.status === 'ACKED')).toBe(true);
  });
  it('multi-channel: the isolated channel does better', () => {
    const r = run('multi-channel', 5);
    expect(r.rate('RX_CH70')).toBeGreaterThan(r.rate('RX_CH60')); expect(r.rate('RX_CH70')).toBeGreaterThan(0.99);
  });
  it('demo project runs its script and reaches the gateway', async () => {
    const e = new SimulationEngine(buildDemoProject(), { scripts: await createScriptRuntime() });
    e.start(); e.runUntil(10e6);
    const s = Object.fromEntries(e.nodeStates().map((n) => [n.id, n]));
    expect(Object.values(s).map((n) => n.scriptError).filter(Boolean)).toEqual([]);
    expect(s.n2.acked).toBeGreaterThan(15);
    expect(s.n5.display).toMatch(/./); // actuator shows what the gateway received
    expect(e.packets.drain().captures.length).toBeGreaterThan(20);
    expect(checkInvariants(e)).toEqual([]); e.dispose();
  });
});
