import type { NetNode, RadioConfig } from '../../types/network';
import type { LogLevel } from '../../types/simulation';
import type { Scheduler } from '../Scheduler';
import type { SimulatedRadio } from '../SimulatedRadio';
import type { ScriptCommand, ScriptInstance } from './types';
import { validateRadio } from '../Validation';
import { supportsRate } from '../RadioModel';
import { parseHex } from '../../utils/bytes';

export interface ScriptHost {
  scheduler: Scheduler;
  log(nodeId: string, level: LogLevel, text: string): void;
  /** Hex address of a named node's default pipe, or null. */
  resolveAddress(ref: string): string | null;
  write(radio: SimulatedRadio, bytes: number[], noAck: boolean, done: (ok: boolean) => void): boolean;
  sensors(radio: SimulatedRadio): Record<string, number | boolean>;
  actuate(radio: SimulatedRadio, value: string): void;
  consumed(radio: SimulatedRadio, count: number): void;
}

const RATES: Record<string, RadioConfig['dataRate']> = { '250kbps': '250K', '250k': '250K', rf24_250kbps: '250K', '1mbps': '1M', '1m': '1M', rf24_1mbps: '1M', '2mbps': '2M', '2m': '2M', rf24_2mbps: '2M' };
const PA: Record<string, RadioConfig['txPower']> = { min: -18, low: -12, high: -6, max: 0, rf24_pa_min: -18, rf24_pa_low: -12, rf24_pa_high: -6, rf24_pa_max: 0, '-18': -18, '-12': -12, '-6': -6, '0': 0 };

/**
 * Drives one node's setup()/loop(). A call returns a list of operations that then run in simulated
 * time: write() holds up what follows until the radio is done, delay() waits.
 */
export class ScriptRunner {
  lastWrite: boolean | null = null;
  error: string | null = null;
  private stopped = false;
  private epoch = 0;

  constructor(readonly owner: NetNode, readonly radio: SimulatedRadio, private script: ScriptInstance, private loopIntervalMs: number, private host: ScriptHost) {}

  start() {
    // RF24's begin() leaves the radio in standby until startListening().
    this.radio.setListening(false);
    this.run('setup');
  }
  /** Stops for good; safe to call from inside a script callback. */
  stop() { if (!this.stopped) { this.stopped = true; this.epoch++; this.script.dispose(); } }

  private run(fn: 'setup' | 'loop') {
    if (this.stopped) return;
    const r = this.radio;
    const result = this.script.call(fn, {
      timeMs: this.host.scheduler.now / 1000, nodeId: r.node.nodeId, name: r.node.name,
      rx: r.rxFifo.map(({ pipe, bytes }) => ({ pipe, bytes })), listening: r.listening, lastWrite: this.lastWrite,
      channel: r.cfg.channel, sensors: this.host.sensors(r),
    });
    if (result.consumed) this.host.consumed(r, result.consumed);
    const waits = result.commands.some((c) => c.op === 'delay' && c.ms > 0);
    this.execute(result.commands, 0, () => {
      if (result.error) return this.fail(`${fn}(): ${result.error}`);
      this.wait(waits ? 0.001 : fn === 'setup' ? 0 : Math.max(this.loopIntervalMs, 1), () => this.run('loop'));
    });
  }

  private wait(ms: number, next: () => void) {
    const e = this.epoch;
    this.host.scheduler.after(ms * 1000, () => { if (e === this.epoch) next(); });
  }

  private fail(message: string) {
    this.error = message;
    this.host.log(this.radio.node.id, 'error', `Script stopped: ${message}`);
    this.stop();
  }

  private execute(cmds: ScriptCommand[], i: number, done: () => void) {
    for (; i < cmds.length; i++) {
      if (this.stopped) return;
      const c = cmds[i];
      const next = () => this.execute(cmds, i + 1, done);
      try {
        if (c.op === 'delay') { this.wait(Math.min(Number(c.ms) || 0, 3_600_000), next); return; }
        if (c.op === 'write') {
          const e = this.epoch;
          const queued = this.host.write(this.radio, c.bytes, c.noAck, (ok) => {
            if (e !== this.epoch) return;
            this.lastWrite = ok;
            // Leave the radio's own call stack before continuing.
            this.host.scheduler.after(0, () => { if (e === this.epoch) next(); });
          });
          if (queued) return;
          this.lastWrite = false;
          continue;
        }
        this.apply(c);
      } catch (e) { this.fail((e as Error).message); return; }
    }
    done();
  }

  private apply(c: ScriptCommand) {
    const r = this.radio;
    switch (c.op) {
      case 'log': this.host.log(r.node.id, 'info', String(c.text)); break;
      case 'actuator': this.host.actuate(r, String(c.value)); break;
      case 'listen': r.setListening(!!c.on); break;
      case 'power': if (c.on) r.powerOn(); else r.powerOff(); break;
      case 'ackPayload': {
        const q = r.ackQueue.get(c.pipe) ?? [];
        if (q.length < 3) q.push(c.bytes);
        r.ackQueue.set(c.pipe, q);
        break;
      }
      case 'openWritingPipe': this.configure({ txAddress: this.address(c.address) }); break;
      case 'openReadingPipe': {
        if (!Number.isInteger(c.pipe) || c.pipe < 0 || c.pipe > 5) throw new RangeError('Pipe must be 0-5');
        const a = this.address(c.address);
        this.configure({ pipes: r.cfg.pipes.map((p, i) => (i === c.pipe ? { enabled: true, address: c.pipe < 2 ? a : a.slice(-2) } : p)) });
        break;
      }
      case 'closeReadingPipe': this.configure({ pipes: r.cfg.pipes.map((p, i) => (i === c.pipe ? { ...p, enabled: false } : p)) }); break;
      case 'config': this.configure(this.setting(c.key, c.value, c.extra)); break;
      default: throw new Error('Unknown operation');
    }
  }

  private address(ref: string): string {
    const named = this.host.resolveAddress(ref);
    if (named) return named;
    const hex = parseHex(ref.length % 2 ? `0${ref}` : ref);
    if (!hex || hex.length === 0 || hex.length > 5) throw new Error(`Unknown node or invalid address: ${ref}`);
    return hex.map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().padStart(this.radio.cfg.addressWidth * 2, '0');
  }

  private setting(key: string, value: unknown, extra: unknown): Partial<RadioConfig> {
    const s = String(value).toLowerCase();
    switch (key) {
      case 'channel': return { channel: value as number };
      case 'dataRate':
        if (!RATES[s]) throw new Error(`Unknown data rate: ${value}`);
        if (!supportsRate(this.radio.node.hardware!.moduleType, RATES[s])) throw new Error('nRF24L01 (non-plus) does not support 250 kbps');
        return { dataRate: RATES[s] };
      case 'paLevel':
        if (!(s in PA)) throw new Error(`Unknown PA level: ${value}`);
        return { txPower: PA[s] };
      case 'autoAck': return value ? { autoAck: true } : { autoAck: false, dynamicPayload: false, ackPayload: false };
      case 'retries': return { ard: (Number(value) + 1) * 250, arc: Number(extra) };
      case 'payloadSize': return { payloadSize: value as number };
      case 'crc': return { crc: Number(value) as RadioConfig['crc'] };
      case 'addressWidth': return { addressWidth: value as RadioConfig['addressWidth'] };
      case 'dynamicPayload': return value ? { dynamicPayload: true, autoAck: true } : { dynamicPayload: false, ackPayload: false };
      case 'ackPayload': return { ackPayload: true, dynamicPayload: true, autoAck: true };
      default: throw new Error(`Unknown setting: ${key}`);
    }
  }

  private configure(patch: Partial<RadioConfig>) {
    const radio = { ...this.radio.cfg, ...patch };
    const bad = validateRadio(radio).find((i) => i.severity === 'error');
    if (bad) throw new Error(`Invalid radio setting (${bad.code})`);
    this.radio.node = { ...this.radio.node, radio };
    this.radio.retune();
  }
}
