import { describe, expect, it } from 'vitest';
import { createNode, defaultRadio } from '../../src/nodes/catalog';
import { ackTurnaroundUs, airtimeUs, channelRejectionDb, frameBits, matchPipe, normalizeAddress, pipeAddress } from '../../src/simulation/RadioModel';
import { bitErrorRate, noiseFloorDbm, marginDb, packetErrorRate } from '../../src/simulation/InterferenceModel';
import { PropagationModel } from '../../src/simulation/PropagationModel';
import { validateNode, validateRadio } from '../../src/simulation/Validation';
import { compactKeys, DataGenerator, sampleSize } from '../../src/simulation/DataGenerator';
import { defaultEnvironment, defaultGenerator } from '../../src/nodes/catalog';
import { Scheduler } from '../../src/simulation/Scheduler';
import { Random } from '../../src/utils/random';
import type { RadioConfig } from '../../src/types/network';

const radio = (o: Partial<RadioConfig> = {}) => ({ ...defaultRadio(1, 'TRX'), ...o });
const codes = (r: RadioConfig) => validateRadio(r).map((i) => i.code);

describe('frame timing', () => {
  it('counts every field of an Enhanced ShockBurst frame', () => {
    expect(frameBits(radio(), 32)).toBe(8 + 40 + 9 + 256 + 16);
    expect(airtimeUs(radio(), 32)).toBeCloseTo(329);
    expect(airtimeUs(radio({ dataRate: '2M' }), 32)).toBeCloseTo(164.5);
    expect(airtimeUs(radio({ dataRate: '250K' }), 32)).toBeCloseTo(1316);
  });
  it('omits the control field in plain ShockBurst', () => {
    expect(frameBits(radio({ autoAck: false, dynamicPayload: false, arc: 0, crc: 0 }), 1)).toBe(8 + 40 + 8);
  });
  it('reproduces the datasheet limits for ACK payloads within ARD = 250 µs', () => {
    expect(ackTurnaroundUs(radio({ dataRate: '2M' }), 15)).toBeLessThanOrEqual(250);
    expect(ackTurnaroundUs(radio({ dataRate: '1M' }), 5)).toBeLessThanOrEqual(250);
    expect(ackTurnaroundUs(radio({ dataRate: '1M' }), 6)).toBeGreaterThan(250);
    expect(ackTurnaroundUs(radio({ dataRate: '250K' }), 0)).toBeGreaterThan(250);
    expect(ackTurnaroundUs(radio({ dataRate: '250K' }), 0)).toBeLessThanOrEqual(500);
  });
});

describe('addresses and pipes', () => {
  it('shares upper bytes of pipe 1 with pipes 2-5', () => {
    const r = radio();
    r.pipes[1].address = 'AABBCCDD01'; r.pipes[3] = { enabled: true, address: '7F' };
    expect(pipeAddress(r, 3)).toBe('AABBCCDD7F');
    expect(matchPipe(r, 'AABBCCDD7F')).toBe(3);
    expect(matchPipe(r, 'AABBCCDD02')).toBeNull();
  });
  it('uses the least significant bytes for shorter widths', () => {
    expect(normalizeAddress('AABBCCDD01', 3)).toBe('CCDD01');
  });
});

describe('propagation', () => {
  const env = { ...defaultEnvironment(), pathLossExponent: 3, shadowingSigmaDb: 0, metersPerPixel: 1 };
  it('follows the log-distance formula', () => {
    const p = new PropagationModel(env);
    expect(PropagationModel.referenceLossDb(2476)).toBeCloseTo(40.33, 1);
    expect(p.meanPathLossDb(100, 2476) - p.meanPathLossDb(10, 2476)).toBeCloseTo(30);
    expect(p.meanPathLossDb(p.rangeForBudgetM(85, 2476), 2476)).toBeCloseTo(85);
  });
  it('has reciprocal, repeatable shadowing with the requested spread', () => {
    const p = new PropagationModel({ ...env, shadowingSigmaDb: 6 });
    expect(p.shadowingDb('a', 'b')).toBe(p.shadowingDb('b', 'a'));
    const xs = Array.from({ length: 4000 }, (_, i) => p.shadowingDb('a', `n${i}`));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(Math.abs(mean)).toBeLessThan(0.4);
    expect(Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length)).toBeCloseTo(6, 0);
  });
});

describe('error model', () => {
  it('gives 0.1 % BER exactly at sensitivity', () => {
    const env = defaultEnvironment();
    expect(marginDb(-85, noiseFloorDbm('1M', -85, env), 0, '1M')).toBeCloseTo(0);
    expect(bitErrorRate(0)).toBeCloseTo(0.001);
  });
  it('is monotonic', () => {
    const per = [-6, -3, 0, 2, 4, 8].map((m) => packetErrorRate(m, 329));
    expect([...per].sort((a, b) => b - a)).toEqual(per);
    expect(per[0]).toBeGreaterThan(0.99); expect(per[5]).toBeLessThan(1e-6);
  });
  it('rejects distant channels more than adjacent ones', () => {
    expect(channelRejectionDb('1M', 0)).toBe(0);
    expect(channelRejectionDb('1M', 1)).toBe(1);
    expect(channelRejectionDb('1M', 3)).toBe(39);
    expect(channelRejectionDb('2M', 1)).toBeCloseTo(2);
  });
});

describe('validation', () => {
  it('accepts defaults and refuses unsupported values', () => {
    expect(codes(radio())).toEqual([]);
    expect(codes(radio({ channel: 126 }))).toContain('V_CHANNEL');
    expect(codes(radio({ ard: 300 }))).toContain('V_ARD');
    expect(codes(radio({ arc: 16 }))).toContain('V_ARC');
    expect(codes(radio({ payloadSize: 33 }))).toContain('V_PAYLOAD_SIZE');
    expect(codes(radio({ txAddress: 'XYZ' }))).toContain('V_TX_ADDRESS');
    expect(codes(radio({ ackPayload: true, dynamicPayload: false }))).toContain('V_ACKPL_NEEDS_DPL');
    expect(codes(radio({ autoAck: false }))).toContain('V_DPL_NEEDS_ACK');
    expect(codes(radio({ dataRate: '250K', ard: 250 }))).toContain('W_ARD_SHORT');
  });
  it('refuses 250 kbps on the non-plus chip', () => {
    const n = createNode('nrf24l01', 1, 0, 0, 'a'); n.radio!.dataRate = '250K';
    expect(validateNode(n).map((i) => i.code)).toContain('V_RATE_MODULE');
  });
  it('reports generated payloads above 32 bytes', () => {
    const n = createNode('transmitter', 1, 0, 0, 'a');
    n.generator!.format = 'json';
    n.generator!.fields.push({ key: 'pressure', kind: 'constant', base: 1013, spread: 0, periodS: 1, decimals: 0 });
    expect(validateNode(n).map((i) => i.code)).toContain('V_PAYLOAD_TOO_LONG');
    n.generator!.format = 'compact-json';
    expect(sampleSize(n.generator!)).toBeLessThanOrEqual(32);
    expect(validateNode(n)).toEqual([]);
  });
});

describe('data generator', () => {
  it('shortens keys without clashes', () => { expect(compactKeys(['temperature', 'time', 'humidity'])).toEqual(['t', 'ti', 'h']); });
  it('sends on change only', () => {
    const g = new DataGenerator({ ...defaultGenerator(true), trigger: 'on-change', fields: [{ key: 'a', kind: 'constant', base: 5, spread: 0, periodS: 1, decimals: 0 }] }, new Random(1));
    expect(g.next(0)).not.toBeNull(); expect(g.next(1)).toBeNull();
  });
  it('keeps sensor values near their mean', () => {
    const g = new DataGenerator(defaultGenerator(true), new Random(3));
    const v = Array.from({ length: 5000 }, (_, i) => g.sample(i).temperature as number);
    expect(v.reduce((s, x) => s + x, 0) / v.length).toBeCloseTo(25, 0);
    expect(Math.max(...v)).toBeLessThan(33);
  });
});

describe('scheduler', () => {
  it('runs events in time order, then insertion order, and honours cancel', () => {
    const s = new Scheduler(), out: number[] = [];
    s.at(5, () => out.push(3)); s.at(1, () => out.push(1)); s.at(5, () => out.push(4)); s.at(2, () => out.push(2));
    s.at(3, () => out.push(99)).cancel();
    while (s.step());
    expect(out).toEqual([1, 2, 3, 4]); expect(s.now).toBe(5);
  });
});
