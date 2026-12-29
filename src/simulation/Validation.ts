import type { GeneratorConfig, NetNode, Network, RadioConfig } from '../types/network';
import { BOARDS, isBoard } from '../nodes/catalog';
import { NetworkManager } from './NetworkManager';
import { MAX_PAYLOAD, PIPE_COUNT, SETTLING_US, airtimeUs, currentMa, supportsRate } from './RadioModel';
import { sampleSize } from './DataGenerator';
import { textToBytes } from '../utils/bytes';

export interface Issue { severity: 'error' | 'warning'; code: string; nodeId?: string; params?: Record<string, string | number> }

const isInt = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isHex = (s: string, bytes: number) => new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`).test(s);

export function validateRadio(r: RadioConfig): Issue[] {
  const out: Issue[] = [];
  const err = (code: string, params?: Issue['params']) => out.push({ severity: 'error', code, params });
  const warn = (code: string, params?: Issue['params']) => out.push({ severity: 'warning', code, params });
  if (!isInt(r.channel, 0, 125)) err('V_CHANNEL');
  if (!['250K', '1M', '2M'].includes(r.dataRate)) err('V_RATE');
  if (![-18, -12, -6, 0].includes(r.txPower)) err('V_POWER');
  if (![0, 8, 16].includes(r.crc)) err('V_CRC');
  if (![3, 4, 5].includes(r.addressWidth)) err('V_ADDR_WIDTH');
  if (!isInt(r.ard, 250, 4000) || r.ard % 250) err('V_ARD');
  if (!isInt(r.arc, 0, 15)) err('V_ARC');
  if (!isInt(r.payloadSize, 1, MAX_PAYLOAD)) err('V_PAYLOAD_SIZE');
  const okLen = (s: string) => [3, 4, 5].some((w) => w >= r.addressWidth && isHex(s, w));
  if (!okLen(r.txAddress)) err('V_TX_ADDRESS', { width: r.addressWidth });
  if (r.pipes.length !== PIPE_COUNT) err('V_PIPES');
  else r.pipes.forEach((p, i) => {
    if (i < 2 ? !okLen(p.address) : !isHex(p.address, 1)) err('V_PIPE_ADDRESS', { pipe: i, width: i < 2 ? r.addressWidth : 1 });
  });
  if (r.dynamicPayload && !r.autoAck) err('V_DPL_NEEDS_ACK');
  if (r.ackPayload && !r.dynamicPayload) err('V_ACKPL_NEEDS_DPL');
  if (out.length) return out;
  if (r.autoAck && r.crc === 0) warn('W_CRC_FORCED');
  if (r.autoAck && SETTLING_US + airtimeUs(r, 0) > r.ard) warn('W_ARD_SHORT', { min: Math.ceil((SETTLING_US + airtimeUs(r, 0)) / 250) * 250 });
  if (r.mode !== 'TX' && !r.pipes.some((p) => p.enabled)) warn('W_NO_PIPES');
  return out;
}

export function validateGenerator(g: GeneratorConfig, maxBytes: number): Issue[] {
  const out: Issue[] = [];
  const err = (code: string, params?: Issue['params']) => out.push({ severity: 'error', code, params });
  if (!(g.intervalMs >= 0.1 && g.intervalMs <= 3_600_000)) err('V_INTERVAL');
  if (g.format === 'random-bytes' && !isInt(g.sizeBytes, 1, MAX_PAYLOAD)) err('V_SIZE_BYTES');
  const size = sampleSize(g);
  if (size === null) err('V_HEX');
  else if (size === 0) err('V_EMPTY_PAYLOAD');
  else if (size > maxBytes) err('V_PAYLOAD_TOO_LONG', { size, max: maxBytes });
  return out;
}

export function validateNode(n: NetNode): Issue[] {
  const out: Issue[] = [];
  if (!n.name.trim()) out.push({ severity: 'error', code: 'V_NAME' });
  if (!isInt(n.nodeId, 1, 65535)) out.push({ severity: 'error', code: 'V_NODE_ID' });
  if (n.radio && n.hardware) {
    const h = n.hardware;
    const radio = validateRadio(n.radio);
    out.push(...radio);
    if (!supportsRate(h.moduleType, n.radio.dataRate)) out.push({ severity: 'error', code: 'V_RATE_MODULE' });
    if (!(h.supplyVoltage >= 1.9 && h.supplyVoltage <= 3.6)) out.push({ severity: 'error', code: 'V_VOLTAGE' });
    if (!(h.spiMhz > 0 && h.spiMhz <= 10)) out.push({ severity: 'error', code: 'V_SPI' });
    if (!(h.antennaGainDbi >= -10 && h.antennaGainDbi <= 24)) out.push({ severity: 'error', code: 'V_ANTENNA' });
    if (!isInt(h.cePin, 0, 48) || !isInt(h.csnPin, 0, 48)) out.push({ severity: 'error', code: 'V_PINS' });
    else if (h.cePin === h.csnPin) out.push({ severity: 'error', code: 'V_PINS_SAME' });
    if (n.radio.ackPayload) {
      const len = textToBytes(h.ackPayloadText).length;
      if (len > MAX_PAYLOAD) out.push({ severity: 'error', code: 'V_ACKPL_LONG', params: { size: len } });
      else if (!radio.length && SETTLING_US + airtimeUs(n.radio, len) > n.radio.ard) out.push({ severity: 'warning', code: 'W_ACKPL_ARD', params: { size: len } });
    }
  }
  if (n.generator?.enabled) {
    // A broken generator only stops its own traffic, so it is reported as a warning at node level.
    const max = n.radio && !n.radio.dynamicPayload ? n.radio.payloadSize : MAX_PAYLOAD;
    out.push(...validateGenerator(n.generator, max).map((i) => ({ ...i, severity: 'warning' as const })));
    if (n.radio?.mode === 'RX' && !n.script?.enabled) out.push({ severity: 'warning', code: 'W_RX_GENERATOR' });
  }
  return out.map((i) => ({ ...i, nodeId: n.id }));
}
const validity = new WeakMap<NetNode, boolean>();
/** Cached per object: node objects are replaced, never edited in place, once in use. */
export function isNodeValid(n: NetNode): boolean {
  let v = validity.get(n);
  if (v === undefined) validity.set(n, (v = !validateNode(n).some((i) => i.severity === 'error')));
  return v;
}

/** Whole-network checks: node issues, wiring limits, duplicate ids and address conflicts. */
export function validateNetwork(net: Network): Issue[] {
  const out = net.nodes.flatMap(validateNode);
  const m = new NetworkManager(net);
  const ids = new Map<number, string>();
  for (const n of net.nodes) {
    const other = ids.get(n.nodeId);
    if (other) out.push({ severity: 'warning', code: 'W_DUPLICATE_ID', nodeId: n.id, params: { id: n.nodeId, other } });
    else ids.set(n.nodeId, n.name);
  }
  for (const n of net.nodes) {
    if (isBoard(n.kind)) {
      const radio = m.wired(n.id).find((x) => x.radio);
      const limit = BOARDS[n.kind]!;
      if (!radio) { out.push({ severity: 'warning', code: 'W_BOARD_NO_RADIO', nodeId: n.id }); continue; }
      const h = radio.hardware!;
      if (h.cePin > limit.maxGpio || h.csnPin > limit.maxGpio) out.push({ severity: 'warning', code: 'W_BOARD_PIN', nodeId: radio.id, params: { max: limit.maxGpio, board: n.name } });
      if (h.spiMhz > limit.maxSpiMhz) out.push({ severity: 'warning', code: 'W_BOARD_SPI', nodeId: radio.id, params: { max: limit.maxSpiMhz, board: n.name } });
      const ma = Math.max(currentMa(radio, 'tx'), currentMa(radio, 'rx'));
      if (ma > limit.max3v3Ma) out.push({ severity: 'warning', code: 'W_BOARD_CURRENT', nodeId: radio.id, params: { need: ma, max: limit.max3v3Ma, board: n.name } });
    } else if (n.kind === 'sensor' || n.kind === 'actuator' || n.kind === 'serial_monitor') {
      if (!m.wired(n.id).length) out.push({ severity: 'warning', code: 'W_NOT_WIRED', nodeId: n.id });
    }
  }
  for (const c of m.addressConflicts()) {
    out.push({ severity: 'warning', code: 'W_ADDRESS_CONFLICT', nodeId: c.nodeIds[0], params: { address: c.address, nodes: c.nodeIds.map((i) => m.nodes.get(i)!.name).join(', ') } });
  }
  return out;
}
