import type { Network, RadioConfig } from '../../types/network';
import type { FailureReason, PacketRecord, Totals } from '../../types/simulation';
import type { BenchCommand, Column, TestReport, Verdict } from '../../types/testbench';
import { SimulationEngine } from '../SimulationEngine';
import type { ScriptRuntime } from '../scripting/types';

export interface Metrics {
  completed: number; successPct: number | null; pdrPct: number | null; lossPct: number | null; retryPct: number | null;
  avgMs: number | null; p50Ms: number | null; p95Ms: number | null; maxMs: number | null;
  throughputKbps: number; refused: number; collisions: number;
}
const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);
const mean = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

export function metricsOf(t: Totals, latencies: number[], seconds: number): Metrics {
  const sorted = [...latencies].sort((a, b) => a - b);
  const q = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] / 1000 : null);
  return {
    completed: t.completed, successPct: pct(t.success, t.completed), pdrPct: pct(t.delivered, t.completed), lossPct: pct(t.lost, t.completed),
    retryPct: pct(t.retransmissions, t.attempts), avgMs: t.latencyCount ? t.latencySumUs / t.latencyCount / 1000 : null,
    p50Ms: q(0.5), p95Ms: q(0.95), maxMs: q(1), throughputKbps: (t.payloadBytesDelivered * 8) / seconds / 1000, refused: t.rejectedWrites, collisions: t.collisions,
  };
}
const METRIC_COLUMNS: Column[] = [
  { key: 'completed', format: 'int' }, { key: 'successPct', format: 'pct' }, { key: 'pdrPct', format: 'pct' }, { key: 'retryPct', format: 'pct' },
  { key: 'avgMs', format: 'ms' }, { key: 'p95Ms', format: 'ms' }, { key: 'throughputKbps', format: 'num' }, { key: 'collisions', format: 'int' },
];
const label = (format: Column['format'] = 'text'): Column => ({ key: 'label', format });

const variant = (net: Network, edit: (n: Network) => void) => { const c = structuredClone(net); edit(c); return c; };
const withSeed = (net: Network, i: number) => variant(net, (n) => { n.environment.seed += i; });

/** Runs automated experiments on headless engines. Every figure is measured from a simulation run. */
export class TestBench {
  constructor(private scripts: ScriptRuntime | undefined, private onProgress: (v: number) => void = () => {}) {}
  private done = 0;
  private planned = 1;

  private async run(net: Network, seconds: number, onPacket?: (p: PacketRecord) => void): Promise<Metrics> {
    const e = new SimulationEngine(net, { scripts: this.scripts, keepLatencies: true });
    const seen = new Set<number>();
    try {
      e.start();
      const slices = Math.max(1, Math.ceil(seconds * 4));
      for (let i = 1; i <= slices; i++) {
        e.runUntil((seconds * 1e6 * i) / slices);
        if (onPacket) for (const p of e.packets.drain().packets) if (p.completedUs !== null && !seen.has(p.id)) { seen.add(p.id); onPacket(p); }
        this.onProgress(Math.min(1, (this.done + i / slices) / this.planned));
      }
      this.done++;
      return metricsOf(e.packets.totals, e.packets.latencies, seconds);
    } finally { e.dispose(); }
  }

  async execute({ network, params, projectName }: BenchCommand): Promise<TestReport> {
    const { durationS: T, repeats, threshold } = params;
    this.done = 0;
    const report = (columns: Column[], rows: TestReport['rows'], verdict: Verdict, key: string, format: Column['format'], value: number | null): TestReport => ({
      kind: params.kind, projectName, createdAt: new Date().toISOString(), params, seed: network.environment.seed, columns, rows,
      verdict: value === null && verdict !== 'INFO' ? 'NO_TRAFFIC' : verdict, headline: { key, format, value },
      networkSummary: { nodes: network.nodes.length, radios: network.nodes.filter((n) => n.radio).length, pathLossExponent: network.environment.pathLossExponent, shadowingSigmaDb: network.environment.shadowingSigmaDb },
    });
    const check = (ok: boolean): Verdict => (ok ? 'PASS' : 'FAIL');

    switch (params.kind) {
      case 'success-rate': case 'response-time': {
        this.planned = repeats;
        const rows: Metrics[] = [];
        for (let i = 0; i < repeats; i++) rows.push(await this.run(withSeed(network, i), T));
        const latency = params.kind === 'response-time';
        const columns: Column[] = latency
          ? [label(), { key: 'completed', format: 'int' }, ...(['avgMs', 'p50Ms', 'p95Ms', 'maxMs'] as const).map((key) => ({ key, format: 'ms' as const }))]
          : [label(), ...METRIC_COLUMNS];
        const value = mean(rows.map((r) => (latency ? r.p95Ms : r.successPct)));
        return report(columns, rows.map((r, i) => ({ label: `#${i + 1} (seed ${network.environment.seed + i})`, ...r })), check(latency ? value! <= threshold : value! >= threshold), latency ? 'p95Ms' : 'successPct', latency ? 'ms' : 'pct', value);
      }

      case 'max-rate': {
        const intervals = [50, 20, 10, 5, 2, 1, 0.5, 0.2];
        this.planned = intervals.length;
        let best: number | null = null, any = false;
        const rows: TestReport['rows'] = [];
        for (const ms of intervals) {
          const m = await this.run(variant(network, (n) => n.nodes.forEach((x) => { if (x.generator?.enabled) Object.assign(x.generator, { intervalMs: ms, trigger: 'periodic' }); })), Math.min(T, 5));
          const accepted = pct(m.completed, m.completed + m.refused);
          any ||= m.completed > 0;
          const rate = m.completed / Math.min(T, 5);
          if (m.successPct !== null && m.successPct >= threshold && accepted! >= 99) best = Math.max(best ?? 0, rate);
          rows.push({ label: ms, packetsPerS: rate, acceptedPct: accepted, ...m });
        }
        const columns: Column[] = [{ key: 'label', format: 'ms' }, { key: 'packetsPerS', format: 'num' }, { key: 'acceptedPct', format: 'pct' }, ...METRIC_COLUMNS.slice(1)];
        return report(columns, rows, any ? check(best !== null) : 'NO_TRAFFIC', 'packetsPerS', 'num', best ?? (any ? 0 : null));
      }

      case 'packet-loss': {
        this.planned = repeats;
        interface Link { label: string; sent: number; lost: number; reasons: Map<FailureReason, number> }
        const links = new Map<string, Link>();
        const name = (id: string | null) => network.nodes.find((n) => n.id === id)?.name;
        let sent = 0, lost = 0;
        for (let i = 0; i < repeats; i++) await this.run(withSeed(network, i), T, (p) => {
          const k = `${p.sourceId}|${p.broadcast ? '*' : p.destId}`;
          const l = links.get(k) ?? { label: `${name(p.sourceId)} → ${p.broadcast ? '*' : name(p.destId) ?? p.address}`, sent: 0, lost: 0, reasons: new Map() };
          links.set(k, l);
          l.sent++; sent++;
          if (p.status === 'LOST') { l.lost++; lost++; l.reasons.set(p.failure!, (l.reasons.get(p.failure!) ?? 0) + 1); }
        });
        const rows = [...links.values()].map((l) => ({ label: l.label, completed: l.sent, lost: l.lost, lossPct: pct(l.lost, l.sent), reason: [...l.reasons].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null }));
        const total = pct(lost, sent);
        return report([label(), { key: 'completed', format: 'int' }, { key: 'lost', format: 'int' }, { key: 'lossPct', format: 'pct' }, { key: 'reason', format: 'reason' }], rows, check(total! <= threshold), 'lossPct', 'pct', total);
      }

      case 'concurrent': {
        const senders = network.nodes.filter((n) => n.radio && (n.generator?.enabled || n.script?.enabled) && n.radio.mode !== 'RX');
        this.planned = Math.max(1, senders.length);
        const rows: TestReport['rows'] = [];
        let last: Metrics | null = null;
        for (let k = 1; k <= senders.length; k++) {
          const off = new Set(senders.slice(k).map((n) => n.id));
          last = await this.run(variant(network, (n) => n.nodes.forEach((x) => { if (off.has(x.id)) x.powered = false; })), T);
          rows.push({ label: k, ...last });
        }
        return report([label('int'), ...METRIC_COLUMNS], rows, check((last?.successPct ?? 0) >= threshold), 'successPct', 'pct', last?.successPct ?? null);
      }

      case 'outage': {
        this.planned = 1;
        const node = network.nodes.find((n) => n.id === params.nodeId) ?? network.nodes.find((n) => n.radio && n.radio.mode !== 'TX');
        if (!node) return report([label()], [], 'NO_TRAFFIC', 'successPct', 'pct', null);
        const t1 = (T * 1e6) / 3, t2 = 2 * t1;
        const phases = (['before', 'during', 'after'] as const).map((id) => ({ id, sent: 0, delivered: 0 }));
        let detect: number | null = null, recover: number | null = null;
        await this.run(variant(network, (n) => {
          n.timeline = [{ id: 'off', atMs: t1 / 1000, nodeId: node.id, action: 'power_off' }, { id: 'on', atMs: t2 / 1000, nodeId: node.id, action: 'power_on' }];
        }), T, (p) => {
          if (p.destId !== node.id && p.sourceId !== node.id) return;
          const ph = phases[p.createdUs < t1 ? 0 : p.createdUs < t2 ? 1 : 2];
          ph.sent++;
          if (p.status !== 'LOST') { ph.delivered++; if (p.createdUs >= t2) recover = Math.min(recover ?? Infinity, p.deliveredUs! - t2); }
          else if (p.completedUs! >= t1 && p.createdUs < t2) detect = Math.min(detect ?? Infinity, p.completedUs! - t1);
        });
        const after = pct(phases[2].delivered, phases[2].sent);
        const rows: TestReport['rows'] = phases.map((p, i) => ({ label: p.id, completed: p.sent, pdrPct: pct(p.delivered, p.sent), eventMs: i === 1 && detect !== null ? detect / 1000 : i === 2 && recover !== null ? recover / 1000 : null }));
        return report([label('code'), { key: 'completed', format: 'int' }, { key: 'pdrPct', format: 'pct' }, { key: 'eventMs', format: 'ms' }], rows, check((after ?? 0) >= threshold), 'pdrPct', 'pct', after);
      }

      case 'settings-mismatch': {
        const edge = network.edges.find((e) => e.kind === 'rf');
        const rx = network.nodes.find((n) => n.id === edge?.target);
        if (!edge || !rx) return report([label()], [], 'NO_TRAFFIC', 'successPct', 'pct', null);
        const r = rx.radio!;
        const cases: [string, Partial<RadioConfig>][] = [
          ['same', {}], ['channel', { channel: (r.channel + 5) % 126 }], ['dataRate', { dataRate: r.dataRate === '1M' ? '2M' : '1M' }],
          ['crc', { crc: r.crc === 16 ? 8 : 16 }], ['addressWidth', { addressWidth: r.addressWidth === 5 ? 4 : 5, ...(r.addressWidth === 5 ? {} : { pipes: r.pipes.map((p, i) => (i < 2 ? { ...p, address: p.address.padStart(10, '0') } : p)) }) }],
          ['payload', r.dynamicPayload ? { dynamicPayload: false, ackPayload: false } : { payloadSize: r.payloadSize === 32 ? 16 : 32 }],
          ['address', { pipes: r.pipes.map((p, i) => (i === 1 ? { ...p, address: `${p.address.slice(0, -4)}5A5A` } : p)) }],
        ];
        this.planned = cases.length;
        const rows: TestReport['rows'] = [];
        for (const [name, patch] of cases) {
          let sent = 0, delivered = 0; const reasons = new Map<string, number>();
          await this.run(variant(network, (n) => Object.assign(n.nodes.find((x) => x.id === rx.id)!.radio!, patch)), Math.min(T, 5), (p) => {
            if (p.destId !== rx.id || p.sourceId !== edge.source) return;
            sent++; if (p.status !== 'LOST') delivered++; else reasons.set(p.failure!, (reasons.get(p.failure!) ?? 0) + 1);
          });
          rows.push({ label: name, completed: sent, pdrPct: pct(delivered, sent), reason: [...reasons].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null });
        }
        const blocked = rows.slice(1).every((x) => x.pdrPct === 0);
        const base = rows[0].pdrPct as number | null;
        return report([label('code'), { key: 'completed', format: 'int' }, { key: 'pdrPct', format: 'pct' }, { key: 'reason', format: 'reason' }], rows, check(blocked && (base ?? 0) > 0), 'pdrPct', 'pct', base);
      }

      case 'compare': {
        const variants = params.variants ?? [];
        this.planned = Math.max(1, variants.length * repeats);
        const rows: TestReport['rows'] = [];
        for (const v of variants) {
          const runs: Metrics[] = [];
          for (let i = 0; i < repeats; i++) runs.push(await this.run(variant(withSeed(network, i), (n) => n.nodes.forEach((x) => { if (x.radio) Object.assign(x.radio, v.radio); })), T));
          rows.push({ label: v.name, ...Object.fromEntries((Object.keys(runs[0]) as (keyof Metrics)[]).map((k) => [k, mean(runs.map((r) => r[k]))])) });
        }
        const best = rows.reduce<number | null>((b, r) => (r.successPct === null ? b : Math.max(b ?? 0, r.successPct as number)), null);
        return report([label(), ...METRIC_COLUMNS.map((c) => (c.format === 'int' ? { ...c, format: 'num' as const } : c))], rows, best === null ? 'NO_TRAFFIC' : 'INFO', 'successPct', 'pct', best);
      }
    }
  }
}
