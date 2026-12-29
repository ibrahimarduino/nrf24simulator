import type { Environment, GeneratorConfig, HardwareConfig, ModuleType, NetNode, Network, NodeKind, RadioConfig, RadioMode, ScriptConfig } from '../types/network';

export type Category = 'modules' | 'roles' | 'boards' | 'peripherals' | 'tools';
export interface CatalogEntry { kind: NodeKind; category: Category; hasRadio: boolean; canRunCode: boolean }

export const CATALOG: CatalogEntry[] = [
  { kind: 'nrf24l01', category: 'modules', hasRadio: true, canRunCode: true },
  { kind: 'nrf24l01p_pa', category: 'modules', hasRadio: true, canRunCode: true },
  { kind: 'nrf24l01p', category: 'modules', hasRadio: true, canRunCode: true },
  { kind: 'transmitter', category: 'roles', hasRadio: true, canRunCode: true },
  { kind: 'receiver', category: 'roles', hasRadio: true, canRunCode: true },
  { kind: 'bidirectional', category: 'roles', hasRadio: true, canRunCode: true },
  { kind: 'gateway', category: 'roles', hasRadio: true, canRunCode: true },
  { kind: 'arduino_uno', category: 'boards', hasRadio: false, canRunCode: true },
  { kind: 'arduino_nano', category: 'boards', hasRadio: false, canRunCode: true },
  { kind: 'esp32', category: 'boards', hasRadio: false, canRunCode: true },
  { kind: 'raspberry_pi', category: 'boards', hasRadio: false, canRunCode: true },
  { kind: 'sensor', category: 'peripherals', hasRadio: false, canRunCode: false },
  { kind: 'actuator', category: 'peripherals', hasRadio: false, canRunCode: false },
  { kind: 'serial_monitor', category: 'tools', hasRadio: false, canRunCode: false },
  { kind: 'analyzer', category: 'tools', hasRadio: false, canRunCode: false },
];
const byKind = new Map(CATALOG.map((c) => [c.kind, c]));
export const catalogEntry = (k: NodeKind) => byKind.get(k)!;
export const isBoard = (k: NodeKind) => catalogEntry(k).category === 'boards';

/** Board limits used for wiring checks. 3.3 V figures are typical regulator limits. */
export const BOARDS: Partial<Record<NodeKind, { maxGpio: number; max3v3Ma: number; maxSpiMhz: number }>> = {
  arduino_uno: { maxGpio: 19, max3v3Ma: 50, maxSpiMhz: 8 },
  arduino_nano: { maxGpio: 19, max3v3Ma: 50, maxSpiMhz: 8 },
  esp32: { maxGpio: 39, max3v3Ma: 500, maxSpiMhz: 80 },
  raspberry_pi: { maxGpio: 27, max3v3Ma: 500, maxSpiMhz: 125 },
};

const hexByte = (n: number) => (n & 0xff).toString(16).padStart(2, '0').toUpperCase();
/** Every node id gets its own pipe-1 address, so new nodes never collide by default. */
export const addressForNode = (nodeId: number) => `C2${hexByte(nodeId >> 8)}${hexByte(nodeId)}C201`;

export function defaultRadio(nodeId: number, mode: RadioMode): RadioConfig {
  return {
    channel: 76, dataRate: '1M', txPower: 0, crc: 16, addressWidth: 5,
    autoAck: true, ard: 1500, arc: 15, payloadSize: 32, dynamicPayload: true, ackPayload: false,
    txAddress: 'E7E7E7E7E7',
    pipes: [
      { enabled: false, address: 'E7E7E7E7E7' },
      { enabled: true, address: addressForNode(nodeId) },
      ...[2, 3, 4, 5].map((i) => ({ enabled: false, address: hexByte(i) })),
    ],
    mode,
  };
}
export const defaultHardware = (moduleType: ModuleType): HardwareConfig => ({
  moduleType, antennaGainDbi: moduleType === 'nRF24L01+PA/LNA' ? 2 : 0, supplyVoltage: 3.3, spiMhz: 8,
  cePin: 9, csnPin: 10, acceptBroadcast: true, ackPayloadText: 'ACK',
});
export const defaultGenerator = (enabled: boolean): GeneratorConfig => ({
  enabled, trigger: 'periodic', intervalMs: 1000, changeThreshold: 0.5, format: 'compact-json', literal: 'Hello', sizeBytes: 16,
  fields: [
    { key: 'temperature', kind: 'sensor', base: 25, spread: 1.5, periodS: 60, decimals: 1 },
    { key: 'humidity', kind: 'sensor', base: 60, spread: 4, periodS: 60, decimals: 0 },
  ],
  destination: 'links',
});
export const DEFAULT_SCRIPT = `// Virtual API. See docs/VIRTUAL_API.md for differences from the RF24 library.
function setup(radio) {
  radio.begin();
  radio.setChannel(76);
  radio.setDataRate("1Mbps");
  radio.openWritingPipe("NODE2");
  radio.stopListening();
}

function loop(radio) {
  radio.write({ temperature: 25, humidity: 60 });
  delay(1000);
}
`;
export const defaultScript = (): ScriptConfig => ({ enabled: false, source: DEFAULT_SCRIPT, loopIntervalMs: 100 });

const MODULE_OF: Partial<Record<NodeKind, ModuleType>> = { nrf24l01: 'nRF24L01', nrf24l01p_pa: 'nRF24L01+PA/LNA', gateway: 'nRF24L01+PA/LNA' };
const MODE_OF: Partial<Record<NodeKind, RadioMode>> = { transmitter: 'TX', receiver: 'RX', gateway: 'RX' };
const SHORT_NAME: Record<NodeKind, string> = {
  nrf24l01: 'NODE', nrf24l01p: 'NODE', nrf24l01p_pa: 'NODE', transmitter: 'TX', receiver: 'RX', bidirectional: 'BIDI', gateway: 'GATEWAY',
  arduino_uno: 'UNO', arduino_nano: 'NANO', esp32: 'ESP32_', raspberry_pi: 'RPI', sensor: 'SENSOR', actuator: 'ACTUATOR', serial_monitor: 'SERIAL', analyzer: 'ANALYZER',
};

export function createNode(kind: NodeKind, nodeId: number, x: number, y: number, id: string): NetNode {
  const entry = catalogEntry(kind);
  const node: NetNode = { id, kind, nodeId, name: `${SHORT_NAME[kind]}${nodeId}`, x, y, powered: true };
  if (entry.hasRadio) {
    node.radio = defaultRadio(nodeId, MODE_OF[kind] ?? 'TRX');
    node.hardware = defaultHardware(MODULE_OF[kind] ?? 'nRF24L01+');
    node.generator = defaultGenerator(kind === 'transmitter');
    // A gateway listens on all six pipes so that several nodes can report to it.
    if (kind === 'gateway') node.radio.pipes.forEach((p, i) => { if (i > 0) p.enabled = true; });
  }
  if (entry.canRunCode) node.script = defaultScript();
  if (kind === 'sensor') node.generator = defaultGenerator(true);
  if (kind === 'analyzer') node.analyzer = { allChannels: true, channel: 76 };
  return node;
}

export const ENV_PRESETS = {
  'free-space': { pathLossExponent: 2, shadowingSigmaDb: 0 },
  outdoor: { pathLossExponent: 2.4, shadowingSigmaDb: 3 },
  office: { pathLossExponent: 3, shadowingSigmaDb: 4 },
  indoor: { pathLossExponent: 3.8, shadowingSigmaDb: 6 },
} as const;

export const defaultEnvironment = (): Environment => ({
  preset: 'office', ...ENV_PRESETS.office, fadingSigmaDb: 1, noiseRiseDb: 0, forcedLossPct: 0,
  metersPerPixel: 0.05, broadcastAddress: 'B0ADCA5700',
  wifi: { enabled: false, wifiChannel: 11, powerDbm: -60, duty: 0.3 }, seed: 1,
});
export const emptyNetwork = (): Network => ({ nodes: [], edges: [], groups: [], environment: defaultEnvironment(), timeline: [] });
