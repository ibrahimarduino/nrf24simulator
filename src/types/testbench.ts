import type { Network, RadioConfig } from './network';
export type TestKind = 'success-rate' | 'response-time' | 'max-rate' | 'packet-loss' | 'concurrent' | 'outage' | 'settings-mismatch' | 'compare';
export interface Variant { name: string; radio: Partial<Pick<RadioConfig, 'dataRate' | 'txPower' | 'arc' | 'ard'>> }
export interface TestParams {
  kind: TestKind; durationS: number; repeats: number;
  /** Pass limit: percent for most tests, milliseconds for response time. */
  threshold: number;
  /** Outage: the node that loses power. */
  nodeId?: string;
  variants?: Variant[];
}
export type CellFormat = 'text' | 'int' | 'pct' | 'ms' | 'num' | 'reason' | 'code';
export interface Column { key: string; format: CellFormat }
export type Verdict = 'PASS' | 'FAIL' | 'INFO' | 'NO_TRAFFIC';
export interface TestReport {
  kind: TestKind; projectName: string; createdAt: string; params: TestParams; seed: number;
  columns: Column[]; rows: Record<string, string | number | null>[];
  verdict: Verdict;
  /** Figure the verdict is based on. */
  headline: { key: string; format: CellFormat; value: number | null };
  networkSummary: { nodes: number; radios: number; pathLossExponent: number; shadowingSigmaDb: number };
}
export type BenchCommand = { network: Network; params: TestParams; projectName: string };
export type BenchMessage = { type: 'progress'; value: number } | { type: 'done'; report: TestReport } | { type: 'error'; message: string };
