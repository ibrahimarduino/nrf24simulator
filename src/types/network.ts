/** Persistent description of a network. Pure data: shared by UI, engine, storage and tests. */

export type DataRate = '250K' | '1M' | '2M';
export type TxPower = -18 | -12 | -6 | 0;
export type CrcMode = 0 | 8 | 16;
export type AddressWidth = 3 | 4 | 5;
export type RadioMode = 'TX' | 'RX' | 'TRX';
export type ModuleType = 'nRF24L01' | 'nRF24L01+' | 'nRF24L01+PA/LNA';

export type NodeKind =
  | 'nrf24l01' | 'nrf24l01p' | 'nrf24l01p_pa'
  | 'transmitter' | 'receiver' | 'bidirectional' | 'gateway'
  | 'arduino_uno' | 'arduino_nano' | 'esp32' | 'raspberry_pi'
  | 'sensor' | 'actuator' | 'serial_monitor' | 'analyzer';

export interface PipeConfig {
  enabled: boolean;
  /** Hex, MSB first. Pipes 0-1 hold a full address, pipes 2-5 hold one byte (LSB) as on the chip. */
  address: string;
}

/** Settings that exist as registers on the real chip. */
export interface RadioConfig {
  channel: number;
  dataRate: DataRate;
  txPower: TxPower;
  crc: CrcMode;
  addressWidth: AddressWidth;
  autoAck: boolean;
  /** Auto retransmit delay in µs (250..4000, step 250). */
  ard: number;
  /** Auto retransmit count (0..15). */
  arc: number;
  payloadSize: number;
  dynamicPayload: boolean;
  ackPayload: boolean;
  txAddress: string;
  pipes: PipeConfig[];
  mode: RadioMode;
}

/** Properties of the virtual hardware model; these are not nRF24 registers. */
export interface HardwareConfig {
  moduleType: ModuleType;
  antennaGainDbi: number;
  supplyVoltage: number;
  spiMhz: number;
  cePin: number;
  csnPin: number;
  /** Virtual-only: listen to the project broadcast address without using a pipe. */
  acceptBroadcast: boolean;
  /** Static ACK payload text used when radio.ackPayload is on. */
  ackPayloadText: string;
}

export type FieldKind = 'constant' | 'random' | 'sensor' | 'sine' | 'counter' | 'boolean';
export interface GeneratorField {
  key: string;
  kind: FieldKind;
  /** constant value / mean / midpoint / start */
  base: number;
  /** spread: ± range, standard deviation, amplitude or counter step */
  spread: number;
  /** sine period in seconds */
  periodS: number;
  decimals: number;
}
export type PayloadFormat = 'json' | 'compact-json' | 'float32' | 'text' | 'hex' | 'random-bytes';
export type SendTrigger = 'periodic' | 'on-change' | 'random';
export type DestinationMode = 'links' | 'address' | 'broadcast';

export interface GeneratorConfig {
  enabled: boolean;
  trigger: SendTrigger;
  intervalMs: number;
  /** Minimum change of any field before an on-change send. */
  changeThreshold: number;
  format: PayloadFormat;
  /** Used by text and hex formats. */
  literal: string;
  /** Used by random-bytes. */
  sizeBytes: number;
  fields: GeneratorField[];
  destination: DestinationMode;
}

export interface ScriptConfig {
  enabled: boolean;
  source: string;
  /** Pause between loop() calls when the script itself requests no delay. */
  loopIntervalMs: number;
}

export interface AnalyzerConfig { allChannels: boolean; channel: number }

export interface NetNode {
  id: string;
  kind: NodeKind;
  name: string;
  nodeId: number;
  x: number;
  y: number;
  powered: boolean;
  groupId?: string;
  radio?: RadioConfig;
  hardware?: HardwareConfig;
  generator?: GeneratorConfig;
  script?: ScriptConfig;
  analyzer?: AnalyzerConfig;
}

/**
 * wire: physical wiring (MCU, sensor, actuator, serial monitor).
 * rf: an address programmed by the sender's firmware. It does not guarantee communication.
 */
export interface NetEdge {
  id: string;
  kind: 'wire' | 'rf';
  source: string;
  target: string;
  /** Address the sender writes to TX_ADDR for this link. */
  address?: string;
  pipe?: number;
}

export interface NodeGroup { id: string; name: string }

export interface WifiInterferer {
  enabled: boolean;
  /** Wi-Fi channel 1..13, 20 MHz wide. */
  wifiChannel: number;
  /** Total received power at every node, dBm. */
  powerDbm: number;
  /** Fraction of airtime in use, 0..1. */
  duty: number;
}

export interface Environment {
  preset: 'free-space' | 'outdoor' | 'office' | 'indoor' | 'custom';
  pathLossExponent: number;
  /** σ of per-link log-normal shadowing (static, reciprocal). */
  shadowingSigmaDb: number;
  /** σ of an extra per-packet variation. */
  fadingSigmaDb: number;
  /** Rise of the noise floor over the receiver's own noise. */
  noiseRiseDb: number;
  /** Artificial additional loss for experiments, 0..100. */
  forcedLossPct: number;
  metersPerPixel: number;
  broadcastAddress: string;
  wifi: WifiInterferer;
  seed: number;
}

export type TimelineAction = 'power_off' | 'power_on' | 'set_channel';
export interface TimelineEvent { id: string; atMs: number; nodeId: string; action: TimelineAction; value?: number }

export interface Network {
  nodes: NetNode[];
  edges: NetEdge[];
  groups: NodeGroup[];
  environment: Environment;
  timeline: TimelineEvent[];
}

export interface ProjectFile {
  format: 'nrf24-network-simulator';
  version: 1;
  name: string;
  network: Network;
}
