import type { GeneratorConfig, GeneratorField } from '../types/network';
import { Random } from '../utils/random';
import { parseHex, textToBytes } from '../utils/bytes';

type Values = Record<string, number | boolean>;

/** Shortest unique prefix per key, so readings fit in 32 bytes: temperature → t. */
export function compactKeys(keys: string[]): string[] {
  const used = new Set<string>();
  return keys.map((k) => {
    let n = 1;
    while (n < k.length && used.has(k.slice(0, n))) n++;
    let s = k.slice(0, n);
    for (let i = 2; used.has(s); i++) s = k + i;
    used.add(s);
    return s;
  });
}

/** Produces a node's payloads from its configured fields. Values are virtual, not measurements. */
export class DataGenerator {
  private state = new Map<string, number>();
  private last: Values | null = null;
  constructor(private cfg: GeneratorConfig, private rng: Random) {}

  sample(timeS: number): Values {
    return Object.fromEntries(this.cfg.fields.map((f) => [f.key, this.field(f, timeS)]));
  }

  private field(f: GeneratorField, timeS: number): number | boolean {
    let v: number;
    switch (f.kind) {
      case 'constant': v = f.base; break;
      case 'random': v = f.base + (this.rng.next() * 2 - 1) * f.spread; break;
      case 'sine': v = f.base + f.spread * Math.sin((2 * Math.PI * timeS) / Math.max(f.periodS, 0.001)); break;
      case 'counter': v = (this.state.get(f.key) ?? f.base - f.spread) + f.spread; this.state.set(f.key, v); break;
      case 'boolean': return this.rng.next() < 0.5;
      case 'sensor': {
        // Mean-reverting walk: neighbouring readings are correlated and settle at ±spread.
        const prev = this.state.get(f.key) ?? f.base;
        const theta = 0.05;
        v = prev + theta * (f.base - prev) + f.spread * Math.sqrt(2 * theta) * this.rng.gaussian();
        this.state.set(f.key, v);
      }
    }
    return Number(v.toFixed(f.decimals));
  }

  /** Next payload, or null when an on-change generator has nothing new to report. */
  next(timeS: number): number[] | null {
    const values = this.sample(timeS);
    if (this.cfg.trigger === 'on-change' && this.last) {
      const changed = Object.keys(values).some((k) => Math.abs(Number(values[k]) - Number(this.last![k])) >= this.cfg.changeThreshold);
      if (!changed) return null;
    }
    this.last = values;
    return this.encode(values);
  }

  delayMs(): number {
    if (this.cfg.trigger === 'random') return Math.max(this.rng.exponential(this.cfg.intervalMs), 0.1);
    // ±0.5 % oscillator tolerance, so independent nodes drift relative to each other.
    return this.cfg.intervalMs * (1 + (this.rng.next() - 0.5) * 0.01);
  }

  encode(values: Values): number[] | null {
    const { format, literal, sizeBytes, fields } = this.cfg;
    switch (format) {
      case 'json': return textToBytes(JSON.stringify(values));
      case 'compact-json': {
        const short = compactKeys(fields.map((f) => f.key));
        return textToBytes(JSON.stringify(Object.fromEntries(fields.map((f, i) => [short[i], values[f.key]]))));
      }
      case 'float32': {
        const dv = new DataView(new ArrayBuffer(fields.length * 4));
        fields.forEach((f, i) => dv.setFloat32(i * 4, Number(values[f.key]), true));
        return Array.from(new Uint8Array(dv.buffer));
      }
      case 'text': return textToBytes(literal);
      case 'hex': return parseHex(literal);
      case 'random-bytes': return Array.from({ length: sizeBytes }, () => Math.floor(this.rng.next() * 256));
    }
  }
}

/** Size of a typical payload, or null if the hex literal is malformed. */
export function sampleSize(cfg: GeneratorConfig): number | null {
  const g = new DataGenerator({ ...cfg, trigger: 'periodic' }, new Random(1));
  return g.next(0)?.length ?? null;
}
