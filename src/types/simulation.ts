import type { DataRate, Network } from './network';

/** Reasons a radio link cannot work, or a packet was not received. */
export type FailureReason =
  | 'CHANNEL_MISMATCH' | 'RATE_MISMATCH' | 'ADDRESS_MISMATCH' | 'ADDRESS_WIDTH_MISMATCH'
  | 'CRC_MISMATCH' | 'FRAME_MISMATCH' | 'PAYLOAD_SIZE_MISMATCH' | 'DPL_MISMATCH'
  | 'NOT_LISTENING' | 'POWERED_OFF' | 'INVALID_CONFIG' | 'NO_TARGET'
  | 'OUT_OF_RANGE' | 'WEAK_SIGNAL' | 'COLLISION' | 'WIFI_INTERFERENCE' | 'FORCED_LOSS'
  | 'HALF_DUPLEX' | 'RECEIVER_BUSY' | 'RX_FIFO_FULL' | 'ACK_LOST' | 'ACK_TOO_LONG' | 'NO_ACK_SENT' | 'ABORTED' | 'WRONG_RECEIVER' | 'FALSE_DUPLICATE';

export type PacketStatus =
  | 'QUEUED' | 'IN_AIR'
  | 'ACKED'            // delivered and acknowledged
  | 'DELIVERED'        // delivered, no ACK was requested
  | 'DELIVERED_NO_ACK' // delivered, but the sender never saw an ACK
  | 'LOST';
export type AckStatus = 'NOT_REQUESTED' | 'PENDING' | 'RECEIVED' | 'TIMEOUT';

export interface Reception { nodeId: string; pipe: number | null; rssi: number; atUs: number; duplicate: boolean; corrupted: boolean }
export interface AttemptRecord { index: number; startUs: number; endUs: number; outcome: 'ACKED' | 'SENT' | 'FAILED'; reason?: FailureReason }

export interface PacketRecord {
  id: number;
  sourceId: string;
  /** Intended destination, resolved from the address; null when no node owns it. */
  destId: string | null;
  broadcast: boolean;
  address: string;
  pipe: number | null;
  channel: number;
  dataRate: DataRate;
  payload: number[];
  createdUs: number;
  firstTxUs: number | null;
  deliveredUs: number | null;
  completedUs: number | null;
  attempts: AttemptRecord[];
  retries: number;
  ack: AckStatus;
  ackPayload: number[] | null;
  status: PacketStatus;
  failure: FailureReason | null;
  receptions: Reception[];
}

export type RadioState = 'OFF' | 'STANDBY' | 'RX' | 'TX' | 'ACK_WAIT' | 'TX_ACK';
export type LinkHealth = 'connected' | 'disconnected' | 'off';

export interface NodeRuntime {
  id: string;
  state: RadioState;
  health: LinkHealth;
  /** Simulated estimate; the real chip only offers a 1-bit RPD flag. */
  lastRssi: number | null;
  lastTxUs: number | null;
  lastRxUs: number | null;
  sent: number;
  acked: number;
  failed: number;
  received: number;
  duplicates: number;
  retransmissions: number;
  bytesTx: number;
  bytesRx: number;
  rejectedWrites: number;
  chargeMicroAmpSec: number;
  avgCurrentMa: number;
  /** Latest payload seen by a sensor/actuator wired to a radio. */
  display: string | null;
  scriptError: string | null;
}

export interface Totals {
  completed: number; delivered: number; lost: number; success: number; failed: number;
  attempts: number; retransmissions: number; latencySumUs: number; latencyCount: number;
  payloadBytesDelivered: number; airtimeUs: number; collisions: number; rejectedWrites: number; ackLost: number;
}

export interface TimeBin {
  t: number; // seconds, bin start
  sent: number; delivered: number; lost: number;
  latencySumUs: number; latencyCount: number;
  bytesDelivered: number; bytesOnAir: number; airtimeUs: number;
}

export type LogLevel = 'info' | 'rx' | 'tx' | 'warn' | 'error';
export interface LogEntry { seq: number; tUs: number; nodeId: string | null; level: LogLevel; text: string }

export interface CapturedFrame {
  seq: number; analyzerId: string; tUs: number; channel: number; rssi: number;
  kind: 'DATA' | 'ACK'; address: string; length: number; packetId: number; attempt: number; payload: number[]; crcOk: boolean;
}

/** Short-lived description of a frame on the air, for canvas animation. */
export interface AirEvent { from: string; to: string | null; kind: 'DATA' | 'ACK'; ok: boolean; packetId: number }

export type SimStatus = 'stopped' | 'running' | 'paused';

export interface SimSnapshot {
  status: SimStatus;
  timeUs: number;
  requestedSpeed: number;
  effectiveSpeed: number;
  nodes: NodeRuntime[];
  totals: Totals;
  bins: TimeBin[];
  packets: PacketRecord[];
  logs: LogEntry[];
  captures: CapturedFrame[];
  air: AirEvent[];
  /** Nodes switched by the timeline since the start; UI shows it, project is unchanged. */
  events: number;
}

export type SendTarget = { type: 'node'; nodeId: string; pipe: number } | { type: 'address'; address: string } | { type: 'broadcast' };
export interface SendRequest { sourceId: string; target: SendTarget; payload: number[]; noAck: boolean }

export type WorkerCommand =
  | { type: 'load'; network: Network }
  | { type: 'update'; network: Network }
  | { type: 'start' } | { type: 'pause' } | { type: 'stop' } | { type: 'reset' }
  | { type: 'step'; unit: 'event' | 'packet' }
  | { type: 'speed'; value: number }
  | { type: 'send'; request: SendRequest };
export type WorkerMessage = { type: 'ready' } | { type: 'snapshot'; snapshot: SimSnapshot; full: boolean } | { type: 'error'; message: string };
