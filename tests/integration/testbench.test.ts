import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../../scenarios';
import { TestBench } from '../../src/simulation/testbench/TestBench';
import type { TestKind, TestParams } from '../../src/types/testbench';

const run = (scenario: string, kind: TestKind, o: Partial<TestParams> = {}) =>
  new TestBench(undefined).execute({ network: SCENARIOS.find((s) => s.id === scenario)!.build(), projectName: 't', params: { kind, durationS: 4, repeats: 2, threshold: 95, ...o } });

describe('test bench', () => {
  it('measures success rate', async () => {
    const good = await run('star', 'success-rate'), bad = await run('address-mismatch', 'success-rate');
    expect(good.verdict).toBe('PASS'); expect(good.rows).toHaveLength(2);
    expect(bad.verdict).toBe('FAIL'); expect(bad.headline.value).toBeCloseTo(50, -1);
  });
  it('measures response time', async () => {
    const r = await run('star', 'response-time', { threshold: 5 });
    expect(r.verdict).toBe('PASS'); expect(r.headline.value).toBeGreaterThan(0.2);
    expect(r.rows[0].p50Ms as number).toBeLessThanOrEqual(r.rows[0].p95Ms as number);
  });
  it('finds a finite maximum rate', async () => {
    const r = await run('many-to-many', 'max-rate');
    expect(r.headline.value).toBeGreaterThan(50); expect(r.rows.at(-1)!.acceptedPct as number).toBeLessThan(99);
  });
  it('breaks packet loss down by link and cause', async () => {
    const r = await run('channel-mismatch', 'packet-loss', { threshold: 5 });
    expect(r.verdict).toBe('FAIL'); expect(r.rows.find((x) => x.lossPct === 100)!.reason).toBe('CHANNEL_MISMATCH');
  });
  it('adds senders one at a time', async () => {
    const r = await run('congestion', 'concurrent');
    expect(r.rows).toHaveLength(6); expect(r.rows[5].collisions as number).toBeGreaterThan(r.rows[0].collisions as number);
  });
  it('measures outage and recovery', async () => {
    const r = await run('point-to-point', 'outage', { durationS: 15 });
    expect(r.rows.map((x) => x.pdrPct)).toEqual([100, 0, 100]); expect(r.verdict).toBe('PASS');
  });
  it('shows which setting differences break a link', async () => {
    const r = await run('point-to-point', 'settings-mismatch');
    expect(r.verdict).toBe('PASS');
    expect(Object.fromEntries(r.rows.map((x) => [x.label, x.reason]))).toMatchObject({ same: null, channel: 'CHANNEL_MISMATCH', dataRate: 'RATE_MISMATCH', crc: 'CRC_MISMATCH', address: 'ADDRESS_MISMATCH' });
  });
  it('compares variants', async () => {
    const r = await run('range', 'compare', { variants: [{ name: 'low', radio: { txPower: -18 } }, { name: 'high', radio: { txPower: 0 } }] });
    expect(r.rows[1].successPct as number).toBeGreaterThan(r.rows[0].successPct as number);
  });
  it('says so when nothing was sent', async () => {
    const n = SCENARIOS[1].build(); n.nodes.forEach((x) => { if (x.generator) x.generator.enabled = false; });
    const r = await new TestBench(undefined).execute({ network: n, projectName: 't', params: { kind: 'success-rate', durationS: 1, repeats: 1, threshold: 95 } });
    expect(r.verdict).toBe('NO_TRAFFIC');
  });
});
