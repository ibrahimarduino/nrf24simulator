import type { NetNode, Network, TimelineEvent } from '../types/network';
import type { FailureReason, LogLevel, NodeRuntime, PacketStatus, SendRequest } from '../types/simulation';
import { Random, hashString } from '../utils/random';
import { describePayload } from '../utils/bytes';
import { ChannelModel, type ReceptionQuality, type Transmission } from './ChannelModel';
import { DataGenerator } from './DataGenerator';
import { noiseFloorDbm } from './InterferenceModel';
import { NetworkManager, defaultPipe, framingIssues, isBroadcastAddress } from './NetworkManager';
import { PacketManager } from './PacketManager';
import { PropagationModel } from './PropagationModel';
import { MAX_PAYLOAD, airtimeUs, effectiveCrc, eirpDbm, matchPipe, normalizeAddress, pipeAddress, sensitivityDbm, spiTransferUs } from './RadioModel';
import { Scheduler } from './Scheduler';
import { SimulatedRadio, type Outgoing, type RadioHost } from './SimulatedRadio';
import { isNodeValid } from './Validation';
import { ScriptRunner, type ScriptHost } from './scripting/ScriptRunner';
import type { ScriptRuntime } from './scripting/types';

/** Below this margin a receiver cannot even synchronise to the address. */
const DETECTION_MARGIN_DB = -6;
/** MCU reaction time before it empties the RX FIFO when no script is in charge. */
const FIFO_SERVICE_US = 50;
/** Range of the firmware's reaction to a failed packet; an assumption, typical of a polling loop. */
const FAILURE_SERVICE_US = [20, 500] as const;

const ACK_FAILURES = new Set<FailureReason | undefined>(['NO_ACK_SENT', 'ACK_TOO_LONG', 'ACK_LOST']);

export interface EngineOptions { scripts?: ScriptRuntime; keepLatencies?: boolean }

interface Stats {
  sent: number; acked: number; failed: number; received: number; duplicates: number; retransmissions: number;
  bytesTx: number; bytesRx: number; rejectedWrites: number;
  lastRssi: number | null; lastTxUs: number | null; lastRxUs: number | null; lastTxOk: boolean | null; display: string | null;
}
const newStats = (): Stats => ({ sent: 0, acked: 0, failed: 0, received: 0, duplicates: 0, retransmissions: 0, bytesTx: 0, bytesRx: 0, rejectedWrites: 0, lastRssi: null, lastTxUs: null, lastRxUs: null, lastTxOk: null, display: null });

interface Source { owner: NetNode; gen: DataGenerator; key: string; cancelled: boolean }

/**
 * Discrete-event simulation of a network. Knows nothing about the UI, wall-clock time or threads:
 * callers advance it with runUntil() or step().
 */
export class SimulationEngine implements RadioHost, ScriptHost {
  readonly scheduler = new Scheduler();
  readonly packets: PacketManager;
  readonly radios = new Map<string, SimulatedRadio>();
  private manager!: NetworkManager;
  private channel: ChannelModel;
  private propagation: PropagationModel;
  private rng: Random;
  private stats = new Map<string, Stats>();
  private sources = new Map<string, Source>();
  private runners = new Map<string, ScriptRunner>();
  private runnerKeys = new Map<string, string>();
  private linkCursor = new Map<string, number>();
  private writeCallbacks = new Map<number, (ok: boolean) => void>();
  private overrides = new Map<string, boolean>();
  private sensorValues = new Map<string, Record<string, number | boolean>>();
  private frameId = 1;
  private started = false;
  eventsApplied = 0;

  constructor(private network: Network, private options: EngineOptions = {}) {
    this.packets = new PacketManager(options.keepLatencies);
    this.rng = new Random(hashString(`engine|${network.environment.seed}`));
    this.propagation = new PropagationModel(network.environment);
    this.channel = new ChannelModel(network.environment, this.rng);
    this.sync(network, null);
  }

  get now() { return this.scheduler.now; }
  get links() { return this.manager; }

  // ── Control ────────────────────────────────────────────────────────────────

  start() {
    if (this.started) return;
    this.started = true;
    for (const e of this.network.timeline) this.scheduler.at(e.atMs * 1000, () => this.timelineEvent(e));
    this.refreshApps();
  }

  /** Advances simulated time. `stop` is polled so callers can enforce a wall-clock budget. */
  runUntil(timeUs: number, stop?: () => boolean): boolean {
    for (let i = 1; ; i++) {
      const t = this.scheduler.peek();
      if (t === null || t > timeUs) break;
      this.scheduler.step();
      if (stop && i % 64 === 0 && stop()) return false;
    }
    this.scheduler.now = Math.max(this.scheduler.now, timeUs);
    return true;
  }
  step() { return this.scheduler.step(); }
  /** Runs until one more packet completes, or `limitUs` of simulated time passes. */
  stepPacket(limitUs = 60_000_000) {
    const target = this.packets.totals.completed + 1, end = this.now + limitUs;
    while (this.packets.totals.completed < target && this.now < end) if (!this.scheduler.step()) return;
  }
  dispose() { for (const r of this.runners.values()) r.stop(); this.runners.clear(); }

  /** Applies edits made while running; traffic state of untouched nodes survives. */
  update(network: Network) { this.sync(network, this.network); }

  private sync(network: Network, previous: Network | null) {
    const envChanged = !!previous && JSON.stringify(previous.environment) !== JSON.stringify(network.environment);
    this.network = network;
    if (envChanged) {
      this.propagation = new PropagationModel(network.environment);
      this.channel = new ChannelModel(network.environment, this.rng);
    }
    this.manager = new NetworkManager(network, this.propagation);
    const old = new Map(previous?.nodes.map((n) => [n.id, n]));
    for (const [id, radio] of this.radios) if (!this.manager.nodes.get(id)?.radio) { radio.powerOff(); this.radios.delete(id); }
    for (const n of network.nodes) {
      if (!this.stats.has(n.id)) this.stats.set(n.id, newStats());
      const before = old.get(n.id);
      if (before && before.powered !== n.powered) this.overrides.delete(n.id);
      if (!n.radio) continue;
      let radio = this.radios.get(n.id);
      if (!radio) this.radios.set(n.id, (radio = new SimulatedRadio(n, this)));
      else if (JSON.stringify([before?.radio, before?.hardware]) !== JSON.stringify([n.radio, n.hardware])) {
        radio.node = n;
        radio.setListening(n.radio.mode !== 'TX');
        radio.retune();
        this.runnerKeys.delete(n.id); // scripts re-run setup() on top of the new settings
      } else radio.node = { ...n, radio: radio.node.radio };
      this.applyPower(radio);
    }
    if (this.started) this.refreshApps();
  }

  private isPowered(n: NetNode) { return this.overrides.get(n.id) ?? n.powered; }
  private applyPower(radio: SimulatedRadio) {
    const n = radio.node;
    const board = this.manager.boardOf(n.id);
    const on = this.isPowered(n) && (!board || this.isPowered(board));
    if (on && !isNodeValid(n)) {
      radio.powerOff('INVALID_CONFIG');
      this.log(n.id, 'error', 'Invalid configuration: the radio stays off');
    } else if (on) radio.powerOn();
    else radio.powerOff();
  }

  setPower(nodeId: string, on: boolean) {
    this.overrides.set(nodeId, on);
    this.log(nodeId, on ? 'info' : 'warn', on ? 'Power on' : 'Power off');
    for (const r of this.radios.values()) if (r.node.id === nodeId || this.manager.boardOf(r.node.id)?.id === nodeId) {
      this.applyPower(r);
      if (on) this.runnerKeys.delete(r.node.id); // a rebooted node runs setup() again
    }
    if (this.started) this.refreshApps();
  }

  private timelineEvent(e: TimelineEvent) {
    this.eventsApplied++;
    if (e.action === 'set_channel') {
      const r = this.radios.get(e.nodeId);
      if (!r || !Number.isInteger(e.value) || e.value! < 0 || e.value! > 125) return;
      r.node = { ...r.node, radio: { ...r.cfg, channel: e.value! } };
      r.retune();
      this.log(e.nodeId, 'warn', `Channel changed to ${e.value}`);
    } else this.setPower(e.nodeId, e.action === 'power_on');
  }

  // ── Applications: generators and scripts ───────────────────────────────────

  private refreshApps() {
    const wanted = new Map<string, { radio: SimulatedRadio; owner: NetNode }>();
    for (const radio of this.radios.values()) {
      const id = radio.node.id;
      const spec = this.manager.scriptOf(radio.node);
      const key = spec && radio.isOn && this.options.scripts ? JSON.stringify([spec.owner.id, spec.source, spec.loopIntervalMs]) : null;
      if (key !== (this.runnerKeys.get(id) ?? null) || (!key && this.runners.has(id))) {
        const had = this.runners.get(id);
        had?.stop(); this.runners.delete(id); this.runnerKeys.delete(id);
        if (key && spec) {
          const runner = new ScriptRunner(spec.owner, radio, this.options.scripts!.create(spec.source, hashString(`${this.network.environment.seed}|${id}`)), spec.loopIntervalMs, this);
          this.runners.set(id, runner); this.runnerKeys.set(id, key);
          this.scheduler.after(0, () => { if (this.runners.get(id) === runner) runner.start(); });
        } else if (had) radio.setListening(radio.cfg.mode !== 'TX');
      }
      for (const owner of [radio.node, ...this.manager.peripheralsOf(id).filter((p) => p.kind === 'sensor')]) {
        // With a script in charge, only sensors keep producing values, for sensors.read().
        if (!owner.generator?.enabled || !this.isPowered(owner) || (key && owner === radio.node)) continue;
        wanted.set(`${id}|${owner.id}`, { radio, owner });
      }
    }
    for (const [k, s] of this.sources) {
      const w = wanted.get(k);
      if (!w || s.key !== JSON.stringify(w.owner.generator)) { s.cancelled = true; this.sources.delete(k); }
    }
    for (const [k, { radio, owner }] of wanted) {
      if (this.sources.has(k)) continue;
      const rng = new Random(hashString(`${this.network.environment.seed}|gen|${k}`));
      const s: Source = { owner, gen: new DataGenerator(owner.generator!, rng), key: JSON.stringify(owner.generator), cancelled: false };
      this.sources.set(k, s);
      // Nodes boot at different moments, within the first interval.
      this.scheduler.after(rng.next() * Math.min(owner.generator!.intervalMs, 1000) * 1000, () => this.tick(s, radio.node.id));
    }
  }

  private tick(s: Source, radioId: string) {
    const radio = this.radios.get(radioId);
    if (s.cancelled || !radio) return;
    const cfg = s.owner.generator!;
    if (this.runners.has(radioId)) {
      this.sensorValues.set(s.owner.id, s.gen.sample(this.now / 1e6));
    } else if (radio.isOn) {
      const payload = s.gen.next(this.now / 1e6);
      if (payload) {
        if (s.owner.id !== radioId) this.statOf(s.owner.id).display = describePayload(payload);
        this.sendGenerated(radio, payload, cfg.destination);
      }
    }
    this.scheduler.after(s.gen.delayMs() * 1000, () => this.tick(s, radioId));
  }

  private sendGenerated(radio: SimulatedRadio, payload: number[], mode: 'links' | 'address' | 'broadcast') {
    if (mode === 'broadcast') { this.submit(radio, { address: this.network.environment.broadcastAddress, destId: null, broadcast: true, noAck: true }, payload); return; }
    const links = mode === 'links' ? this.network.edges.filter((e) => e.kind === 'rf' && e.source === radio.node.id) : [];
    if (links.length) {
      const i = (this.linkCursor.get(radio.node.id) ?? 0) % links.length;
      this.linkCursor.set(radio.node.id, i + 1);
      this.submit(radio, { address: links[i].address ?? radio.cfg.txAddress, destId: links[i].target, broadcast: false, noAck: false }, payload);
    } else this.submit(radio, { address: radio.cfg.txAddress, destId: this.ownerOf(radio, radio.cfg.txAddress), broadcast: false, noAck: false }, payload);
  }

  /** Node that listens on an address, preferring one that shares the sender's channel. */
  private ownerOf(from: SimulatedRadio, address: string): string | null {
    const all = [...this.radios.values()].filter((r) => r !== from && matchPipe(r.cfg, address) !== null);
    return (all.find((r) => r.cfg.channel === from.cfg.channel) ?? all[0])?.node.id ?? null;
  }

  /** Sends a message typed by the user. Returns an error code, or null when it was queued. */
  send(req: SendRequest): string | null {
    const radio = this.radios.get(req.sourceId);
    if (!radio) return 'NO_RADIO';
    if (!radio.isOn) return 'POWERED_OFF';
    let dest: Destination;
    if (req.target.type === 'broadcast') dest = { address: this.network.environment.broadcastAddress, destId: null, broadcast: true, noAck: true };
    else if (req.target.type === 'node') {
      const t = this.radios.get(req.target.nodeId);
      if (!t || !(req.target.pipe >= 0 && req.target.pipe <= 5)) return 'NO_TARGET';
      dest = { address: pipeAddress(t.cfg, req.target.pipe), destId: t.node.id, broadcast: false, noAck: req.noAck };
    } else dest = { address: req.target.address, destId: this.ownerOf(radio, req.target.address), broadcast: false, noAck: req.noAck };
    return this.submit(radio, dest, req.payload);
  }

  private submit(radio: SimulatedRadio, d: Destination, data: number[], done?: (ok: boolean) => void): string | null {
    const id = radio.node.id, cfg = radio.cfg, st = this.statOf(id);
    const reject = (code: string, text: string) => {
      st.rejectedWrites++; this.packets.totals.rejectedWrites++;
      this.log(id, 'warn', text);
      return code;
    };
    if (cfg.mode === 'RX' && !this.runners.has(id)) return reject('RX_ONLY', 'Write refused: node is in receive-only mode');
    const max = cfg.dynamicPayload ? MAX_PAYLOAD : cfg.payloadSize;
    if (data.length < 1 || data.length > max) return reject('PAYLOAD_SIZE', `Write refused: payload is ${data.length} bytes, limit is ${max}`);
    if (!radio.isOn) return reject('POWERED_OFF', 'Write refused: radio is off');
    if (radio.fifoFull) return reject('TX_FIFO_FULL', 'Write refused: TX FIFO is full');
    // Static-length frames are always padded to the configured size.
    const payload = cfg.dynamicPayload ? data : [...data, ...new Array<number>(cfg.payloadSize - data.length).fill(0)];
    const address = normalizeAddress(d.address, cfg.addressWidth);
    const noAck = d.noAck || !cfg.autoAck;
    const dest = d.destId ? this.radios.get(d.destId) : undefined;
    const record = this.packets.create({
      sourceId: id, destId: d.destId, broadcast: d.broadcast, address, pipe: dest ? matchPipe(dest.cfg, address) : null,
      channel: cfg.channel, dataRate: cfg.dataRate, payload, createdUs: this.now, ack: noAck ? 'NOT_REQUESTED' : 'PENDING',
    });
    if (done) this.writeCallbacks.set(record.id, done);
    radio.enqueue({ record, address, payload, noAck, broadcast: d.broadcast });
    return null;
  }

  // ── ScriptHost ─────────────────────────────────────────────────────────────

  log(nodeId: string, level: LogLevel, text: string) { this.packets.log(this.now, nodeId, level, text); }
  resolveAddress(ref: string) {
    const n = this.manager.findByName(ref);
    const cfg = n && this.radios.get(n.id)?.cfg;
    const pipe = cfg ? defaultPipe(cfg) : null;
    return cfg && pipe !== null ? pipeAddress(cfg, pipe) : null;
  }
  write(radio: SimulatedRadio, bytes: number[], noAck: boolean, done: (ok: boolean) => void) {
    return this.submit(radio, { address: radio.cfg.txAddress, destId: this.ownerOf(radio, radio.cfg.txAddress), broadcast: isBroadcastAddress(this.network.environment, radio.cfg, radio.cfg.txAddress), noAck }, bytes, done) === null;
  }
  sensors(radio: SimulatedRadio) {
    return Object.assign({}, ...this.manager.peripheralsOf(radio.node.id).map((p) => this.sensorValues.get(p.id) ?? {})) as Record<string, number | boolean>;
  }
  actuate(radio: SimulatedRadio, value: string) {
    for (const p of this.manager.peripheralsOf(radio.node.id)) if (p.kind === 'actuator') this.statOf(p.id).display = value;
  }
  consumed(radio: SimulatedRadio, count: number) { for (const i of radio.rxFifo.splice(0, count)) this.logReception(radio, i.bytes, i.pipe, i.fromId); }

  // ── RadioHost: frames on the air ───────────────────────────────────────────

  beginFrame(radio: SimulatedRadio, f: Pick<Transmission, 'kind' | 'address' | 'payload' | 'packetId' | 'attempt' | 'pid' | 'noAck' | 'broadcast'>): Transmission {
    const cfg = radio.cfg, id = radio.node.id;
    const t: Transmission = {
      ...f, id: this.frameId++, srcId: id, channel: cfg.channel, radio: cfg, eirp: eirpDbm(radio.node),
      start: this.now, end: this.now + airtimeUs(cfg, f.payload.length), wifiHit: false, aborted: false,
    };
    this.channel.add(t);
    const rec = f.kind === 'DATA' ? this.packets.packets.get(f.packetId) ?? null : null;
    this.packets.onAir(rec, t.end - t.start, f.payload.length, t.start, f.attempt > 1);
    if (f.kind === 'DATA') {
      const st = this.statOf(id);
      st.lastTxUs = this.now; st.bytesTx += f.payload.length;
      if (f.attempt > 1) st.retransmissions++;
      if (rec) {
        rec.firstTxUs ??= t.start; rec.status = 'IN_AIR'; rec.retries = f.attempt - 1;
        rec.channel = cfg.channel;
        if (rec.attempts.length < 16) rec.attempts.push({ index: f.attempt, startUs: t.start, endUs: t.end, outcome: 'SENT' });
        this.packets.touch(rec);
      }
    }
    for (const r of this.radios.values()) {
      if (r === radio || !r.canLock(t) || !this.decodable(t, r)) continue;
      if (this.margin(t, r) > DETECTION_MARGIN_DB) r.locked = t;
    }
    return t;
  }

  endFrame(t: Transmission) {
    const results = new Map<string, FailureReason | null>();
    for (const r of this.radios.values()) {
      if (r.locked !== t) continue;
      r.locked = null;
      results.set(r.node.id, t.aborted ? 'ABORTED' : t.kind === 'DATA' ? this.receiveData(t, r) : this.receiveAck(t, r));
    }
    this.sniff(t);
    if (t.aborted) return;
    if (t.kind === 'ACK') {
      const ptx = this.packets.packets.get(t.packetId)?.sourceId ?? null;
      this.packets.airEvent({ from: t.srcId, to: ptx, kind: 'ACK', ok: ptx !== null && results.get(ptx) === null, packetId: t.packetId });
      return;
    }
    this.dataOutcome(t, results);
  }

  /** Works out why the intended receiver missed the frame, if it did. */
  private dataOutcome(t: Transmission, results: Map<string, FailureReason | null>) {
    const rec = this.packets.packets.get(t.packetId);
    const sender = this.radios.get(t.srcId);
    if (!rec || !sender) return;
    if (t.broadcast) {
      for (const [id, reason] of results) this.packets.airEvent({ from: t.srcId, to: id, kind: 'DATA', ok: reason === null, packetId: t.packetId });
      if (!results.size) this.packets.airEvent({ from: t.srcId, to: null, kind: 'DATA', ok: false, packetId: t.packetId });
      const ok = [...results.values()].some((r) => r === null);
      sender.reportMiss(ok ? null : ([...results.values()][0] ?? 'NO_TARGET'));
      return;
    }
    const dest = rec.destId ? this.radios.get(rec.destId) : undefined;
    let reason: FailureReason | null;
    if (!dest) reason = 'NO_TARGET';
    else if (results.has(dest.node.id)) reason = results.get(dest.node.id)!;
    else reason = this.missReason(t, dest);
    this.packets.airEvent({ from: t.srcId, to: rec.destId, kind: 'DATA', ok: reason === null, packetId: t.packetId });
    if (reason === 'COLLISION') this.packets.totals.collisions++;
    if (reason === null && dest && !t.noAck) {
      // Delivered; from here only the acknowledgment can go wrong.
      reason = !dest.cfg.autoAck ? 'NO_ACK_SENT' : dest.ackDuration() > sender.cfg.ard ? 'ACK_TOO_LONG' : 'ACK_LOST';
    }
    sender.reportMiss(reason);
  }

  private missReason(t: Transmission, dest: SimulatedRadio): FailureReason {
    if (!dest.isOn) return isNodeValid(dest.node) ? 'POWERED_OFF' : 'INVALID_CONFIG';
    const framing = framingIssues(t.radio, dest.cfg);
    if (framing.length) return framing[0];
    if (matchPipe(dest.cfg, t.address) === null) return 'ADDRESS_MISMATCH';
    if (this.margin(t, dest) <= DETECTION_MARGIN_DB) return 'OUT_OF_RANGE';
    if (dest.locked) return 'RECEIVER_BUSY';
    if (dest.busyTx || dest.rxReadyAt > t.start) return dest.listening ? 'HALF_DUPLEX' : 'NOT_LISTENING';
    return dest.listening ? 'RECEIVER_BUSY' : 'NOT_LISTENING';
  }

  private decodable(t: Transmission, r: SimulatedRadio): boolean {
    if (framingIssues(t.radio, r.cfg).length) return false;
    if (t.kind === 'ACK') return true;
    return matchPipe(r.cfg, t.address) !== null || (t.broadcast && r.node.hardware!.acceptBroadcast);
  }

  private rssi(t: Transmission, r: NetNode): number {
    const src = this.manager.nodes.get(t.srcId);
    if (!src) return -200;
    return t.eirp + (r.hardware?.antennaGainDbi ?? 0) - this.propagation.pathLossDb(src, r, 2400 + t.channel);
  }
  private noise(r: SimulatedRadio) { return noiseFloorDbm(r.cfg.dataRate, sensitivityDbm(r.cfg.dataRate, r.node.hardware!.moduleType), this.network.environment); }
  private margin(t: Transmission, r: SimulatedRadio) {
    return this.rssi(t, r.node) - sensitivityDbm(r.cfg.dataRate, r.node.hardware!.moduleType) - this.network.environment.noiseRiseDb;
  }

  private quality(t: Transmission, r: SimulatedRadio): { rssi: number; q: ReceptionQuality } {
    const rssi = this.rssi(t, r.node) + this.rng.gaussian() * this.network.environment.fadingSigmaDb;
    return { rssi, q: this.channel.quality(t, r.node.id, t.radio.dataRate, rssi, this.noise(r), (f) => this.rssi(f, r.node)) };
  }
  /** Decides whether the bits survived. Returns the reason they did not. */
  private radioLoss(q: ReceptionQuality): FailureReason | null {
    if (this.rng.next() < this.network.environment.forcedLossPct / 100) return 'FORCED_LOSS';
    if (this.rng.next() < q.successProbability) return null;
    if (q.interfered && q.cleanMargin - q.worstMargin > 1) return 'COLLISION';
    if (q.wifi) return 'WIFI_INTERFERENCE';
    return 'WEAK_SIGNAL';
  }

  private receiveData(t: Transmission, r: SimulatedRadio): FailureReason | null {
    const { rssi, q } = this.quality(t, r);
    const st = this.statOf(r.node.id);
    let bytes = t.payload, corrupted = false;
    const loss = this.radioLoss(q);
    if (loss) {
      // Without CRC the chip hands over damaged payloads, provided the address got through.
      const addressOk = this.rng.next() < (1 - q.worstBer) ** (t.radio.addressWidth * 8);
      if (effectiveCrc(r.cfg) !== 0 || loss === 'FORCED_LOSS' || !addressOk) return loss;
      bytes = this.flipBits(bytes, q.worstBer); corrupted = true;
    }
    const pipe = matchPipe(r.cfg, t.address);
    const outcome = r.acceptData(t, pipe, bytes);
    if (outcome === 'fifo-full') return 'RX_FIFO_FULL';
    const rec = this.packets.packets.get(t.packetId);
    st.lastRssi = rssi; st.lastRxUs = this.now;
    const intended = !!rec && (rec.broadcast || rec.destId === null || rec.destId === r.node.id);
    if (outcome === 'duplicate') {
      st.duplicates++;
      if (rec && intended && !rec.receptions.some((x) => x.nodeId === r.node.id)) return 'FALSE_DUPLICATE';
    } else {
      st.received++; st.bytesRx += bytes.length;
      if (corrupted) this.log(r.node.id, 'warn', 'Received a corrupted payload (CRC is disabled)');
    }
    if (rec) {
      if (rec.receptions.length < 64) rec.receptions.push({ nodeId: r.node.id, pipe, rssi, atUs: this.now, duplicate: outcome === 'duplicate', corrupted });
      if (intended && outcome === 'stored') this.packets.delivered(rec, this.now);
      this.packets.touch(rec);
    }
    return null;
  }

  private flipBits(bytes: number[], ber: number): number[] {
    const out = [...bytes];
    let flipped = false;
    for (let i = 0; i < out.length; i++) for (let b = 0; b < 8; b++) if (this.rng.next() < ber) { out[i] ^= 1 << b; flipped = true; }
    if (!flipped) out[Math.floor(this.rng.next() * out.length)] ^= 1 << Math.floor(this.rng.next() * 8);
    return out;
  }

  private receiveAck(t: Transmission, r: SimulatedRadio): FailureReason | null {
    const { rssi, q } = this.quality(t, r);
    const loss = this.radioLoss(q);
    if (loss) return loss;
    this.statOf(r.node.id).lastRssi = rssi;
    r.ackReceived(t.payload, t.srcId);
    return null;
  }

  /** Network analyzers hear everything strong enough at their position; they never transmit. */
  private sniff(t: Transmission) {
    for (const n of this.network.nodes) {
      if (n.kind !== 'analyzer' || !this.isPowered(n) || !(n.analyzer!.allChannels || n.analyzer!.channel === t.channel)) continue;
      const rssi = this.rssi(t, n), sens = sensitivityDbm(t.radio.dataRate, 'nRF24L01+');
      const q = this.channel.quality(t, n.id, t.radio.dataRate, rssi, noiseFloorDbm(t.radio.dataRate, sens, this.network.environment), (f) => this.rssi(f, n));
      if (q.worstMargin <= DETECTION_MARGIN_DB) continue;
      this.statOf(n.id).received++;
      this.packets.capture({ analyzerId: n.id, tUs: t.start, channel: t.channel, rssi, kind: t.kind, address: t.address, length: t.payload.length, packetId: t.packetId, attempt: t.attempt, payload: t.payload, crcOk: !t.aborted && this.rng.next() < q.successProbability });
    }
  }

  // ── RadioHost: results ─────────────────────────────────────────────────────

  attemptEnded(o: Outgoing, ok: boolean | null, reason: FailureReason | null) {
    const a = o.record.attempts[o.record.attempts.length - 1];
    if (!a) return;
    a.outcome = ok === null ? (reason ? 'FAILED' : 'SENT') : ok ? 'ACKED' : 'FAILED';
    if (!ok && reason) a.reason = reason;
    this.packets.touch(o.record);
  }

  packetDone(radio: SimulatedRadio, o: Outgoing, ok: boolean, reason: FailureReason | null) {
    const rec = o.record, st = this.statOf(radio.node.id);
    const delivered = rec.deliveredUs !== null;
    let status: PacketStatus, failure: FailureReason | null = reason;
    if (o.noAck) status = delivered ? 'DELIVERED' : 'LOST';
    else {
      rec.ack = ok ? 'RECEIVED' : 'TIMEOUT';
      status = ok && delivered ? 'ACKED' : delivered ? 'DELIVERED_NO_ACK' : 'LOST';
      // An ACK without delivery means another node owns the same address.
      // Once delivered, the ACK problem is the cause, even if a later retry failed for another reason.
      if (status === 'DELIVERED_NO_ACK') failure = rec.attempts.findLast((a) => ACK_FAILURES.has(a.reason))?.reason ?? reason;
      if (ok && !delivered && reason !== 'FALSE_DUPLICATE') failure = 'WRONG_RECEIVER';
    }
    if (status === 'ACKED' || status === 'DELIVERED') failure = null;
    this.packets.complete(rec, status, failure, this.now);
    st.sent++;
    const success = o.noAck ? delivered : ok;
    if (success) st.acked++; else st.failed++;
    st.lastTxOk = success;
    if (status !== 'ACKED' && status !== 'DELIVERED') this.log(radio.node.id, 'error', `Packet #${rec.id} ${status}: ${failure ?? 'unknown'} after ${rec.attempts.length} attempt(s)`);
    const cb = this.writeCallbacks.get(rec.id);
    this.writeCallbacks.delete(rec.id);
    cb?.(ok);
  }

  failureServiceUs() { return FAILURE_SERVICE_US[0] + this.rng.next() * (FAILURE_SERVICE_US[1] - FAILURE_SERVICE_US[0]); }

  fifoFilled(radio: SimulatedRadio) {
    if (this.runners.has(radio.node.id)) return; // the script reads the FIFO itself
    const item = radio.rxFifo[radio.rxFifo.length - 1];
    this.scheduler.after(FIFO_SERVICE_US + spiTransferUs(item.bytes.length, radio.node.hardware!.spiMhz), () => {
      const i = radio.rxFifo.indexOf(item);
      if (i < 0) return;
      radio.rxFifo.splice(i, 1);
      this.logReception(radio, item.bytes, item.pipe, item.fromId);
      this.actuate(radio, describePayload(item.bytes));
    });
  }
  private logReception(radio: SimulatedRadio, bytes: number[], pipe: number | null, fromId: string) {
    this.log(radio.node.id, 'rx', `[${pipe === null ? 'BC' : `P${pipe}`}] ${this.manager.nodes.get(fromId)?.name ?? '?'} → ${describePayload(bytes)}`);
  }

  // ── State for observers ────────────────────────────────────────────────────

  private statOf(id: string): Stats {
    let s = this.stats.get(id);
    if (!s) this.stats.set(id, (s = newStats()));
    return s;
  }

  /** Current configuration including changes made by scripts and the timeline. */
  liveNetwork(): Network {
    return { ...this.network, nodes: this.network.nodes.map((n) => ({ ...n, powered: this.isPowered(n), radio: this.radios.get(n.id)?.cfg ?? n.radio })) };
  }

  /** `cachedHealth` skips the O(n²) link check for callers that poll often. */
  nodeStates(cachedHealth?: Map<string, NodeRuntime['health']>): NodeRuntime[] {
    const live = new NetworkManager(this.liveNetwork(), this.propagation);
    const radios = live.radios();
    return this.network.nodes.map((n) => {
      const st = this.statOf(n.id), radio = this.radios.get(n.id);
      const charge = radio?.chargeMicroAmpSec() ?? 0;
      let health: NodeRuntime['health'];
      const cached = cachedHealth?.get(n.id);
      if (cached) health = cached;
      else if (radio) {
        const self = live.nodes.get(n.id)!;
        // The latest exchange decides; without one, ask whether any peer is usable at all.
        const linked = () => radios.some((o) => o.id !== n.id && this.radios.get(o.id)!.isOn && (live.evaluate(self, o).usable || live.evaluate(o, self).usable));
        health = !radio.isOn ? 'off' : st.lastTxOk === false || !linked() ? 'disconnected' : 'connected';
      } else health = !this.isPowered(n) ? 'off' : n.kind === 'analyzer' || live.wired(n.id).length ? 'connected' : 'disconnected';
      return {
        id: n.id, state: radio?.state ?? 'STANDBY', health,
        lastRssi: st.lastRssi, lastTxUs: st.lastTxUs, lastRxUs: st.lastRxUs,
        sent: st.sent, acked: st.acked, failed: st.failed, received: st.received, duplicates: st.duplicates, retransmissions: st.retransmissions,
        bytesTx: st.bytesTx, bytesRx: st.bytesRx, rejectedWrites: st.rejectedWrites,
        chargeMicroAmpSec: charge, avgCurrentMa: this.now > 0 ? charge / 1000 / (this.now / 1e6) : 0,
        display: st.display, scriptError: this.runners.get(n.id)?.error ?? null,
      };
    });
  }
}

interface Destination { address: string; destId: string | null; broadcast: boolean; noAck: boolean }
