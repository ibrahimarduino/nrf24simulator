import type { NetNode } from '../types/network';
import type { FailureReason, PacketRecord, RadioState } from '../types/simulation';
import type { Transmission } from './ChannelModel';
import type { ScheduledEvent, Scheduler } from './Scheduler';
import { textToBytes } from '../utils/bytes';
import { FIFO_DEPTH, SETTLING_US, airtimeUs, currentMa, spiTransferUs, usesEnhancedFraming } from './RadioModel';

export interface Outgoing {
  record: PacketRecord; address: string; payload: number[]; noAck: boolean; broadcast: boolean;
  pid: number; attempt: number;
  /** Why the latest attempt will fail if no ACK turns up. */
  pendingReason: FailureReason | null;
}
export interface RxItem { pipe: number | null; bytes: number[]; packetId: number; fromId: string }

/** What the state machine needs from the engine. */
export interface RadioHost {
  readonly scheduler: Scheduler;
  beginFrame(radio: SimulatedRadio, f: Pick<Transmission, 'kind' | 'address' | 'payload' | 'packetId' | 'attempt' | 'pid' | 'noAck' | 'broadcast'>): Transmission;
  endFrame(t: Transmission): void;
  attemptEnded(out: Outgoing, ok: boolean | null, reason: FailureReason | null): void;
  packetDone(radio: SimulatedRadio, out: Outgoing, ok: boolean, reason: FailureReason | null): void;
  fifoFilled(radio: SimulatedRadio): void;
  /** Time the MCU takes to notice MAX_RT and flush the failed packet. */
  failureServiceUs(): number;
}

/**
 * Enhanced ShockBurst state machine for one half-duplex transceiver:
 * 3-level FIFOs, 130 µs settling, ACK window, ARD/ARC, 2-bit packet ids.
 */
export class SimulatedRadio {
  state: RadioState = 'OFF';
  /** True when CE is held high in receive mode while idle. */
  listening: boolean;
  /** Receiver is settled and can detect frames starting at or after this time. */
  rxReadyAt = Infinity;
  /** The frame currently being received. */
  locked: Transmission | null = null;
  readonly rxFifo: RxItem[] = [];
  /** ACK payloads queued by a script, per pipe. */
  readonly ackQueue = new Map<number, number[][]>();
  private queue: Outgoing[] = [];
  private current: Outgoing | null = null;
  private onAir: Transmission | null = null;
  private pid = 0;
  private ackTimer: ScheduledEvent | null = null;
  /** Bumped on power-off so that events scheduled before it do nothing. */
  private epoch = 0;
  private lastFailed = false;
  private lastSeen: string | null = null;
  private stateSince = 0;
  /** mA·µs */
  private charge = 0;

  constructor(public node: NetNode, private host: RadioHost) { this.listening = node.radio!.mode !== 'TX'; }

  get cfg() { return this.node.radio!; }
  get isOn() { return this.state !== 'OFF'; }
  get busyTx() { return this.state === 'TX' || this.state === 'TX_ACK' || this.state === 'ACK_WAIT'; }

  powerOn() {
    if (this.isOn) return;
    this.setState('STANDBY');
    this.idle();
  }
  powerOff(reason: FailureReason = 'POWERED_OFF') {
    if (!this.isOn) return;
    this.epoch++;
    this.ackTimer?.cancel(); this.ackTimer = null;
    if (this.onAir) { this.onAir.aborted = true; this.onAir = null; }
    const dropped = this.queue;
    this.queue = []; this.current = null; this.locked = null; this.lastSeen = null; this.lastFailed = false;
    this.rxFifo.length = 0; this.ackQueue.clear(); this.rxReadyAt = Infinity;
    this.setState('OFF');
    for (const o of dropped) this.host.packetDone(this, o, false, reason);
  }

  setListening(on: boolean) {
    this.listening = on;
    if (this.state === 'RX' || this.state === 'STANDBY') this.idle();
  }
  /** Drops a reception in progress; called when channel, rate or addresses change. */
  retune() { this.locked = null; if (this.state === 'RX') this.rxReadyAt = this.host.scheduler.now + SETTLING_US; }

  /** Loads the TX FIFO. False when all three slots are taken. */
  enqueue(o: Omit<Outgoing, 'pid' | 'attempt' | 'pendingReason'>): boolean {
    if (!this.isOn || this.queue.length >= FIFO_DEPTH) return false;
    this.pid = (this.pid + 1) & 3;
    this.queue.push({ ...o, pid: this.pid, attempt: 0, pendingReason: null });
    // An outgoing ACK is finished first; its completion restarts the queue.
    if (!this.current && this.state !== 'TX_ACK') this.kick();
    return true;
  }
  get fifoFull() { return this.queue.length >= FIFO_DEPTH; }

  private later(delay: number, run: () => void): ScheduledEvent {
    const e = this.epoch;
    return this.host.scheduler.after(delay, () => { if (e === this.epoch) run(); });
  }

  private kick() {
    if (this.current || !this.queue.length) { if (!this.current) this.idle(); return; }
    this.current = this.queue[0];
    this.locked = null; // switching to transmit abandons a reception in progress
    // The chip halts on MAX_RT until firmware clears it. That varying delay also keeps senders from colliding in lockstep forever.
    const service = this.lastFailed ? this.host.failureServiceUs() : 0;
    this.startAttempt(service + spiTransferUs(this.current.payload.length, this.node.hardware!.spiMhz));
  }

  private startAttempt(extraDelay: number) {
    this.setState('TX');
    this.rxReadyAt = Infinity;
    this.later(extraDelay + SETTLING_US, () => {
      const o = this.current!;
      o.attempt++; o.pendingReason = null;
      const t = this.host.beginFrame(this, { kind: 'DATA', address: o.address, payload: o.payload, packetId: o.record.id, attempt: o.attempt, pid: o.pid, noAck: o.noAck, broadcast: o.broadcast });
      this.onAir = t;
      this.host.scheduler.at(t.end, () => { this.onAir = this.onAir === t ? null : this.onAir; this.host.endFrame(t); if (!t.aborted) this.dataSent(o, t); });
    });
  }

  private dataSent(o: Outgoing, t: Transmission) {
    if (o.noAck) {
      this.host.attemptEnded(o, null, o.pendingReason);
      this.finish(o, true, o.pendingReason);
      return;
    }
    this.setState('ACK_WAIT');
    this.rxReadyAt = t.end + SETTLING_US;
    this.ackTimer = this.later(t.radio.ard, () => this.ackTimeout(o));
  }

  private ackTimeout(o: Outgoing) {
    this.locked = null; this.ackTimer = null;
    this.host.attemptEnded(o, false, o.pendingReason);
    if (o.attempt <= this.cfg.arc) this.startAttempt(0);
    else this.finish(o, false, o.pendingReason);
  }

  /** Records what went wrong with the frame just sent, for use if no ACK arrives. */
  reportMiss(reason: FailureReason | null) { if (this.current) this.current.pendingReason = reason; }

  /** The ACK for the current packet has been decoded. */
  ackReceived(ackPayload: number[], fromId: string) {
    const o = this.current;
    if (!o || this.state !== 'ACK_WAIT') return;
    this.ackTimer?.cancel(); this.ackTimer = null;
    if (ackPayload.length) {
      o.record.ackPayload = ackPayload;
      if (this.cfg.ackPayload && this.rxFifo.length < FIFO_DEPTH) {
        this.rxFifo.push({ pipe: 0, bytes: ackPayload, packetId: o.record.id, fromId });
        this.host.fifoFilled(this);
      }
    }
    this.host.attemptEnded(o, true, null);
    this.finish(o, true, o.pendingReason);
  }

  private finish(o: Outgoing, ok: boolean, reason: FailureReason | null) {
    this.queue.shift(); this.current = null; this.lastFailed = !ok;
    this.setState('STANDBY');
    this.host.packetDone(this, o, ok, reason);
    if (!this.current) this.kick();
  }

  private idle() {
    if (!this.listening) { this.setState('STANDBY'); this.rxReadyAt = Infinity; this.locked = null; return; }
    if (this.state !== 'RX') { this.setState('RX'); this.rxReadyAt = this.host.scheduler.now + SETTLING_US; }
  }

  /** Whether a frame starting now can be tracked by this receiver. */
  canLock(t: Transmission): boolean {
    if (this.locked || this.rxReadyAt > t.start) return false;
    return t.kind === 'DATA' ? this.state === 'RX' : this.state === 'ACK_WAIT' && t.address === this.current!.address;
  }

  /**
   * Handles a decoded data frame. Duplicates (same id, address and content as the previous frame)
   * are acknowledged again but not stored, as on the chip.
   */
  acceptData(t: Transmission, pipe: number | null, bytes: number[]): 'stored' | 'duplicate' | 'fifo-full' {
    const signature = usesEnhancedFraming(t.radio) ? `${t.pid}|${t.address}|${bytes.join()}` : null;
    const duplicate = signature !== null && signature === this.lastSeen;
    if (!duplicate) {
      if (this.rxFifo.length >= FIFO_DEPTH) return 'fifo-full';
      this.lastSeen = signature;
      this.rxFifo.push({ pipe, bytes, packetId: t.packetId, fromId: t.srcId });
      this.host.fifoFilled(this);
    }
    if (this.cfg.autoAck && !t.noAck) this.sendAck(t, this.ackPayloadFor(pipe, duplicate));
    return duplicate ? 'duplicate' : 'stored';
  }

  private lastAckPayload: number[] = [];
  private ackPayloadFor(pipe: number | null, duplicate: boolean): number[] {
    if (!this.cfg.ackPayload) return [];
    if (duplicate) return this.lastAckPayload;
    return (this.lastAckPayload = this.ackQueue.get(pipe ?? 0)?.shift() ?? textToBytes(this.node.hardware!.ackPayloadText));
  }
  ackDuration() { return SETTLING_US + airtimeUs(this.cfg, this.cfg.ackPayload ? this.lastAckPayload.length : 0); }

  private sendAck(data: Transmission, payload: number[]) {
    this.setState('TX_ACK');
    this.rxReadyAt = Infinity;
    this.later(SETTLING_US, () => {
      const t = this.host.beginFrame(this, { kind: 'ACK', address: data.address, payload, packetId: data.packetId, attempt: data.attempt, pid: data.pid, noAck: true, broadcast: false });
      this.onAir = t;
      this.host.scheduler.at(t.end, () => {
        if (this.onAir === t) this.onAir = null;
        this.host.endFrame(t);
        if (!t.aborted) this.kick();
      });
    });
  }

  private setState(s: RadioState) {
    this.accountEnergy();
    this.state = s;
  }
  private accountEnergy() {
    const now = this.host.scheduler.now;
    const kind = this.state === 'OFF' ? 'off' : this.state === 'STANDBY' ? 'standby' : this.state === 'TX' || this.state === 'TX_ACK' ? 'tx' : 'rx';
    this.charge += (now - this.stateSince) * currentMa(this.node, kind);
    this.stateSince = now;
  }
  /** Estimated consumption so far, in µA·s. */
  chargeMicroAmpSec() { this.accountEnergy(); return this.charge / 1000; }
}
