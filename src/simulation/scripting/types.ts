/** Contract between the engine and whatever executes node scripts. */
export interface ScriptContext {
  timeMs: number;
  nodeId: number;
  name: string;
  rx: { pipe: number | null; bytes: number[] }[];
  listening: boolean;
  /** Result of the most recent write(), or null before the first one. */
  lastWrite: boolean | null;
  channel: number;
  /** Latest values of generators on wired sensors, merged. */
  sensors: Record<string, number | boolean>;
}
export type ScriptCommand =
  | { op: 'config'; key: string; value: unknown; extra?: unknown }
  | { op: 'write'; bytes: number[]; noAck: boolean }
  | { op: 'openWritingPipe'; address: string }
  | { op: 'openReadingPipe'; pipe: number; address: string }
  | { op: 'closeReadingPipe'; pipe: number }
  | { op: 'listen'; on: boolean }
  | { op: 'power'; on: boolean }
  | { op: 'ackPayload'; pipe: number; bytes: number[] }
  | { op: 'actuator'; value: string }
  | { op: 'delay'; ms: number }
  | { op: 'log'; text: string };
export interface ScriptResult { commands: ScriptCommand[]; consumed: number; error: string | null }
export interface ScriptInstance {
  call(fn: 'setup' | 'loop', ctx: ScriptContext): ScriptResult;
  dispose(): void;
}
export interface ScriptRuntime { create(source: string, seed: number): ScriptInstance }
