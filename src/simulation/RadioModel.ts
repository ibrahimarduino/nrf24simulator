import type { CrcMode, DataRate, ModuleType, NetNode, RadioConfig } from '../types/network';

/**
 * Chip constants. Values come from the nRF24L01+ Product Specification v1.0
 * (timing, sensitivity at 0.1 % BER, C/I, supply current). PA/LNA figures are
 * typical of common third-party boards, not of the Nordic chip itself.
 */
export const RATE_BPS: Record<DataRate, number> = { '250K': 250_000, '1M': 1_000_000, '2M': 2_000_000 };
export const SENSITIVITY_DBM: Record<DataRate, number> = { '250K': -94, '1M': -85, '2M': -82 };
export const CO_CHANNEL_CI_DB: Record<DataRate, number> = { '250K': 12, '1M': 9, '2M': 7 };
export const SETTLING_US = 130;
export const FIFO_DEPTH = 3;
export const MAX_PAYLOAD = 32;
export const PIPE_COUNT = 6;
const PA_GAIN_DB = 20;
const LNA_GAIN_DB = 10;

const isPa = (m: ModuleType) => m === 'nRF24L01+PA/LNA';

/** C/I the receiver tolerates at a carrier offset, in dB (datasheet table, interpolated). */
const CI_TABLE: Record<DataRate, [number, number][]> = {
  '250K': [[0, 12], [1, -12], [2, -33], [3, -38], [6, -50]],
  '1M': [[0, 9], [1, 8], [2, -20], [3, -30], [6, -40]],
  '2M': [[0, 7], [2, 3], [4, -17], [6, -21], [12, -40]],
};
/** How much an interferer is attenuated by the receiver's channel filter. */
export function channelRejectionDb(rate: DataRate, offsetMhz: number): number {
  const t = CI_TABLE[rate], d = Math.abs(offsetMhz);
  const co = t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (d <= t[i][0]) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      return co - (y0 + ((y1 - y0) * (d - x0)) / (x1 - x0));
    }
  }
  return co - t[t.length - 1][1];
}

export const frequencyMhz = (channel: number) => 2400 + channel;
export const sensitivityDbm = (rate: DataRate, m: ModuleType) => SENSITIVITY_DBM[rate] - (isPa(m) ? LNA_GAIN_DB : 0);
/** Radiated power including PA and antenna. */
export function eirpDbm(n: NetNode): number {
  return n.radio!.txPower + (isPa(n.hardware!.moduleType) ? PA_GAIN_DB : 0) + n.hardware!.antennaGainDbi;
}

/** Enhanced ShockBurst adds a 9-bit packet control field; plain ShockBurst does not. */
export const usesEnhancedFraming = (r: RadioConfig) => r.autoAck || r.arc > 0 || r.dynamicPayload;
/** The chip forces CRC on when auto acknowledgment is enabled. */
export const effectiveCrc = (r: RadioConfig): CrcMode => (r.autoAck && r.crc === 0 ? 8 : r.crc);

export function frameBits(r: RadioConfig, payloadLen: number): number {
  return 8 + r.addressWidth * 8 + (usesEnhancedFraming(r) ? 9 : 0) + payloadLen * 8 + effectiveCrc(r);
}
export const airtimeUs = (r: RadioConfig, payloadLen: number) => (frameBits(r, payloadLen) / RATE_BPS[r.dataRate]) * 1e6;
export const spiTransferUs = (bytes: number, spiMhz: number) => ((bytes + 1) * 8) / spiMhz;

/** Time from end of a data frame to the end of its ACK. */
export const ackTurnaroundUs = (r: RadioConfig, ackPayloadLen: number) => SETTLING_US + airtimeUs(r, ackPayloadLen);

const TX_MA: Record<number, number> = { 0: 11.3, [-6]: 9, [-12]: 7.5, [-18]: 7 };
const PA_TX_MA: Record<number, number> = { 0: 115, [-6]: 70, [-12]: 45, [-18]: 30 };
const RX_MA: Record<DataRate, number> = { '250K': 12.6, '1M': 13.1, '2M': 13.5 };
export function currentMa(n: NetNode, state: 'tx' | 'rx' | 'standby' | 'off'): number {
  const pa = isPa(n.hardware!.moduleType);
  switch (state) {
    case 'off': return 0;
    case 'standby': return 0.026;
    case 'tx': return (pa ? PA_TX_MA : TX_MA)[n.radio!.txPower];
    case 'rx': return pa ? 45 : RX_MA[n.radio!.dataRate];
  }
}

/** Address as seen on air: exactly addressWidth bytes (least significant ones). */
export function normalizeAddress(address: string, width: number): string {
  return address.toUpperCase().padStart(width * 2, '0').slice(-width * 2);
}
/** Full address of a pipe. Pipes 2-5 share the upper bytes of pipe 1, as on the chip. */
export function pipeAddress(r: RadioConfig, pipe: number): string {
  const full = pipe < 2 ? r.pipes[pipe].address : r.pipes[1].address.slice(0, -2) + r.pipes[pipe].address.slice(-2);
  return normalizeAddress(full, r.addressWidth);
}
/** Lowest enabled pipe matching an address, or null. */
export function matchPipe(r: RadioConfig, address: string): number | null {
  const a = normalizeAddress(address, r.addressWidth);
  for (let i = 0; i < PIPE_COUNT; i++) if (r.pipes[i].enabled && pipeAddress(r, i) === a) return i;
  return null;
}
export const supportsRate = (m: ModuleType, rate: DataRate) => !(m === 'nRF24L01' && rate === '250K');
