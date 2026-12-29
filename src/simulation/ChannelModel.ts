import type { DataRate, Environment, RadioConfig } from '../types/network';
import type { Random } from '../utils/random';
import { bitErrorRate, dbmToMw, filteredInterferenceMw, marginDb, mwToDbm, wifiInterferenceMw } from './InterferenceModel';
import { RATE_BPS } from './RadioModel';

export type FrameKind = 'DATA' | 'ACK';
/** One frame on the air. `radio` is a copy of the sender's settings at transmission time. */
export interface Transmission {
  id: number;
  srcId: string;
  kind: FrameKind;
  channel: number;
  radio: RadioConfig;
  address: string;
  eirp: number;
  start: number;
  end: number;
  payload: number[];
  packetId: number;
  attempt: number;
  pid: number;
  noAck: boolean;
  broadcast: boolean;
  wifiHit: boolean;
  aborted: boolean;
}

export interface ReceptionQuality {
  /** Probability that every bit in the frame is right. */
  successProbability: number;
  /** Worst bit error rate during the frame. */
  worstBer: number;
  /** Margin with noise only. */
  cleanMargin: number;
  worstMargin: number;
  interfered: boolean;
  wifi: boolean;
}

/** The shared medium: keeps frames on the air and works out what each receiver experiences. */
export class ChannelModel {
  private frames: Transmission[] = [];
  constructor(private env: Environment, private rng: Random) {}

  add(t: Transmission) {
    this.frames = this.frames.filter((f) => f.end > t.start - 20_000);
    t.wifiHit = this.env.wifi.enabled && this.rng.next() < this.env.wifi.duty;
    this.frames.push(t);
  }

  /** Other frames overlapping in time, not sent by the receiver itself. */
  overlapping(t: Transmission, receiverId: string): Transmission[] {
    return this.frames.filter((f) => f !== t && f.srcId !== receiverId && f.start < t.end && f.end > t.start);
  }

  /**
   * Splits the frame at every interferer edge and multiplies per-segment success,
   * so a brief overlap costs less than a full one.
   */
  quality(t: Transmission, receiverId: string, rate: DataRate, signalDbm: number, noiseDbm: number, powerOf: (f: Transmission) => number): ReceptionQuality {
    const others = this.overlapping(t, receiverId).map((f) => ({
      f, mw: filteredInterferenceMw(powerOf(f), rate, f.channel - t.channel),
    }));
    const wifiMw = t.wifiHit ? wifiInterferenceMw(this.env, t.channel, rate) : 0;
    const edges = [t.start, t.end, ...others.flatMap(({ f }) => [f.start, f.end])]
      .filter((x) => x >= t.start && x <= t.end).sort((a, b) => a - b);
    const cleanMargin = marginDb(signalDbm, noiseDbm, 0, rate);
    let p = 1, worst = Infinity;
    for (let i = 1; i < edges.length; i++) {
      const dur = edges[i] - edges[i - 1];
      if (dur <= 0) continue;
      const mid = (edges[i] + edges[i - 1]) / 2;
      const mw = wifiMw + others.reduce((s, { f, mw }) => s + (f.start < mid && f.end > mid ? mw : 0), 0);
      const m = marginDb(signalDbm, noiseDbm, mw, rate);
      worst = Math.min(worst, m);
      p *= (1 - bitErrorRate(m)) ** ((dur * RATE_BPS[rate]) / 1e6);
    }
    const strongest = others.reduce((s, o) => Math.max(s, o.mw), 0);
    return {
      successProbability: p,
      worstBer: bitErrorRate(worst),
      cleanMargin,
      worstMargin: worst,
      // Only call it interference when it matters relative to noise.
      interfered: strongest > 0 && mwToDbm(strongest) > noiseDbm - 3,
      wifi: wifiMw > dbmToMw(noiseDbm - 3) && wifiMw > strongest,
    };
  }
}
