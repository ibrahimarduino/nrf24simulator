import { create } from 'zustand';
import type { AirEvent, CapturedFrame, LogEntry, NodeRuntime, PacketRecord, SimSnapshot, SimStatus, TimeBin, Totals } from '../types/simulation';

const MAX_PACKETS = 5000, MAX_LOGS = 2000, MAX_CAPTURES = 2000, MAX_BINS = 300;

interface SimState {
  ready: boolean; status: SimStatus; timeUs: number; speed: number; effectiveSpeed: number;
  nodes: Record<string, NodeRuntime>; totals: Totals | null; bins: TimeBin[];
  packets: PacketRecord[]; logs: LogEntry[]; captures: CapturedFrame[]; air: AirEvent[];
  ingest(s: SimSnapshot, full: boolean): void;
  clearLogs(): void;
}
const byId = new Map<number, number>(); // packet id → index offset
let base = 0;

/** Mirror of the worker's state. Nothing here is computed by the UI. */
export const useSim = create<SimState>((set) => ({
  ready: false, status: 'stopped', timeUs: 0, speed: 1, effectiveSpeed: 0, nodes: {}, totals: null, bins: [], packets: [], logs: [], captures: [], air: [],
  ingest: (s, full) => set((old) => {
    if (full) { byId.clear(); base = 0; }
    let packets = full ? [] : old.packets;
    if (s.packets.length) {
      packets = packets.slice();
      for (const p of s.packets) {
        const at = byId.get(p.id);
        if (at !== undefined && at >= base) packets[at - base] = p;
        else if (at === undefined) { byId.set(p.id, base + packets.length); packets.push(p); }
      }
      if (packets.length > MAX_PACKETS) {
        const drop = packets.length - MAX_PACKETS;
        for (const p of packets.slice(0, drop)) byId.delete(p.id);
        packets = packets.slice(drop); base += drop;
      }
    }
    const bins = full ? s.bins : s.bins.length ? [...old.bins.filter((b) => b.t < s.bins[0].t), ...s.bins].slice(-MAX_BINS) : old.bins;
    const add = <T,>(a: T[], b: T[], max: number) => (full ? b : b.length ? [...a, ...b].slice(-max) : a);
    return {
      status: s.status, timeUs: s.timeUs, speed: s.requestedSpeed, effectiveSpeed: s.effectiveSpeed, totals: s.totals, air: s.air,
      nodes: Object.fromEntries(s.nodes.map((n) => [n.id, n])), packets, bins,
      logs: add(old.logs, s.logs, MAX_LOGS), captures: add(old.captures, s.captures, MAX_CAPTURES),
    };
  }),
  clearLogs: () => set({ logs: [] }),
}));
