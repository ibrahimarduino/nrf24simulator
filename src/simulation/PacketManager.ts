import type { AirEvent, CapturedFrame, FailureReason, LogEntry, LogLevel, PacketRecord, PacketStatus, TimeBin, Totals } from '../types/simulation';

const MAX_PACKETS = 5000, MAX_LOGS = 2000, MAX_BINS = 300, MAX_CAPTURES = 2000;
export const BIN_US = 1_000_000;

const emptyTotals = (): Totals => ({
  completed: 0, delivered: 0, lost: 0, success: 0, failed: 0, attempts: 0, retransmissions: 0, latencySumUs: 0, latencyCount: 0,
  payloadBytesDelivered: 0, airtimeUs: 0, collisions: 0, rejectedWrites: 0, ackLost: 0,
});

/** Owns packet records, counters, time series and logs, and hands out increments for the UI. */
export class PacketManager {
  readonly packets = new Map<number, PacketRecord>();
  readonly totals = emptyTotals();
  readonly bins: TimeBin[] = [];
  /** Every latency sample; only kept when requested (test bench). */
  readonly latencies: number[] = [];
  private nextId = 1;
  private logSeq = 1;
  private capSeq = 1;
  private dirty = new Set<number>();
  private logs: LogEntry[] = [];
  private newLogs: LogEntry[] = [];
  private newCaptures: CapturedFrame[] = [];
  private air: AirEvent[] = [];
  private dirtyBinFrom = 0;

  constructor(private keepLatencies = false) {}

  create(p: Omit<PacketRecord, 'id' | 'firstTxUs' | 'deliveredUs' | 'completedUs' | 'attempts' | 'retries' | 'ackPayload' | 'status' | 'failure' | 'receptions'>): PacketRecord {
    const rec: PacketRecord = { ...p, id: this.nextId++, firstTxUs: null, deliveredUs: null, completedUs: null, attempts: [], retries: 0, ackPayload: null, status: 'QUEUED', failure: null, receptions: [] };
    this.packets.set(rec.id, rec);
    this.touch(rec);
    if (this.packets.size > MAX_PACKETS) this.packets.delete(this.packets.keys().next().value!);
    return rec;
  }
  touch(p: PacketRecord) { this.dirty.add(p.id); }

  bin(timeUs: number): TimeBin {
    const t = Math.floor(timeUs / BIN_US);
    let last = this.bins[this.bins.length - 1];
    // Quiet seconds are real data: fill the gap with zero bins.
    if (!last || last.t < t) {
      for (let k = last ? Math.max(last.t + 1, t - MAX_BINS + 1) : t; k <= t; k++) {
        this.bins.push({ t: k, sent: 0, delivered: 0, lost: 0, latencySumUs: 0, latencyCount: 0, bytesDelivered: 0, bytesOnAir: 0, airtimeUs: 0 });
      }
      if (this.bins.length > MAX_BINS) this.bins.splice(0, this.bins.length - MAX_BINS);
      last = this.bins[this.bins.length - 1];
    }
    return last;
  }

  onAir(rec: PacketRecord | null, airtime: number, bytes: number, timeUs: number, retransmission: boolean) {
    const b = this.bin(timeUs);
    b.airtimeUs += airtime; b.bytesOnAir += bytes;
    this.totals.airtimeUs += airtime;
    if (rec) {
      this.totals.attempts++;
      if (retransmission) this.totals.retransmissions++;
    }
  }

  delivered(rec: PacketRecord, timeUs: number) {
    if (rec.deliveredUs !== null) return;
    rec.deliveredUs = timeUs;
    const latency = timeUs - rec.createdUs;
    const b = this.bin(timeUs);
    b.latencySumUs += latency; b.latencyCount++; b.bytesDelivered += rec.payload.length;
    this.totals.latencySumUs += latency; this.totals.latencyCount++;
    this.totals.payloadBytesDelivered += rec.payload.length;
    if (this.keepLatencies) this.latencies.push(latency);
    this.touch(rec);
  }

  complete(rec: PacketRecord, status: PacketStatus, failure: FailureReason | null, timeUs: number) {
    const radioOk = rec.ack === 'RECEIVED' || (rec.ack === 'NOT_REQUESTED' && status === 'DELIVERED');
    rec.status = status; rec.failure = failure; rec.completedUs = timeUs;
    const t = this.totals, b = this.bin(timeUs);
    t.completed++; b.sent++;
    if (rec.deliveredUs !== null) { t.delivered++; b.delivered++; } else { t.lost++; b.lost++; }
    if (radioOk) t.success++; else t.failed++;
    if (status === 'DELIVERED_NO_ACK') t.ackLost++;
    this.touch(rec);
  }

  log(tUs: number, nodeId: string | null, level: LogLevel, text: string) {
    const e = { seq: this.logSeq++, tUs, nodeId, level, text: text.slice(0, 500) };
    this.logs.push(e); this.newLogs.push(e);
    if (this.logs.length > MAX_LOGS * 1.5) this.logs = this.logs.slice(-MAX_LOGS);
    if (this.newLogs.length > MAX_LOGS) this.newLogs = this.newLogs.slice(-MAX_LOGS / 2);
  }
  allLogs() { return this.logs; }
  capture(c: Omit<CapturedFrame, 'seq'>) {
    this.newCaptures.push({ ...c, seq: this.capSeq++ });
    if (this.newCaptures.length > MAX_CAPTURES * 1.5) this.newCaptures = this.newCaptures.slice(-MAX_CAPTURES);
  }
  airEvent(e: AirEvent) { if (this.air.length < 60) this.air.push(e); }

  /** Changes since the previous call. */
  drain() {
    const packets = [...this.dirty].map((id) => this.packets.get(id)).filter((p): p is PacketRecord => !!p);
    const bins = this.bins.filter((b) => b.t >= this.dirtyBinFrom);
    if (this.bins.length) this.dirtyBinFrom = this.bins[this.bins.length - 1].t;
    const out = { packets, bins, logs: this.newLogs, captures: this.newCaptures, air: this.air };
    this.dirty.clear(); this.newLogs = []; this.newCaptures = []; this.air = [];
    return out;
  }
}
