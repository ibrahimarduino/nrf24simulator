import type { DataRate, Environment } from '../types/network';
import { CO_CHANNEL_CI_DB, channelRejectionDb } from './RadioModel';

export const dbmToMw = (d: number) => 10 ** (d / 10);
export const mwToDbm = (m: number) => 10 * Math.log10(m);

/** Noise floor implied by the sensitivity: sensitivity − required S/N. */
export const noiseFloorDbm = (rate: DataRate, sensitivity: number, env: Environment) =>
  sensitivity - CO_CHANNEL_CI_DB[rate] + env.noiseRiseDb;

/**
 * Margin above the S/(N+I) that gives 0.1 % BER.
 * 0 dB therefore means "exactly at datasheet sensitivity".
 */
export function marginDb(signalDbm: number, noiseDbm: number, interferenceMw: number, rate: DataRate) {
  return signalDbm - mwToDbm(dbmToMw(noiseDbm) + interferenceMw) - CO_CHANNEL_CI_DB[rate];
}

/** Non-coherent FSK shape BER = ½·e^(−k·snr), scaled to 1e-3 at margin 0 dB. */
export const bitErrorRate = (margin: number) => 0.5 * Math.exp(-Math.log(500) * 10 ** (margin / 10));
export const packetErrorRate = (margin: number, bits: number) => 1 - (1 - bitErrorRate(margin)) ** bits;

/** In-band interference power after the receiver's channel filter. */
export const filteredInterferenceMw = (powerDbm: number, rate: DataRate, offsetMhz: number) =>
  dbmToMw(powerDbm - channelRejectionDb(rate, offsetMhz));

/** Wi-Fi power falling inside the receiver bandwidth, or 0 when the channel is clear of it. */
export function wifiInterferenceMw(env: Environment, channel: number, rate: DataRate): number {
  const w = env.wifi;
  if (!w.enabled) return 0;
  const centre = 2407 + 5 * w.wifiChannel;
  const offset = Math.abs(2400 + channel - centre);
  if (offset > 15) return 0;
  const inBandMhz = rate === '2M' ? 2 : 1;
  // Flat 20 MHz spectrum, then a −20 dB shoulder out to 15 MHz.
  return dbmToMw(w.powerDbm) * (inBandMhz / 20) * (offset <= 10 ? 1 : 0.01);
}
