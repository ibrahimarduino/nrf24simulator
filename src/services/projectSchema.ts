import type { NetNode, Network, ProjectFile } from '../types/network';
import { CATALOG, catalogEntry, isBoard } from '../nodes/catalog';
import { edgeKindFor } from '../simulation/NetworkManager';
import { validateNetwork } from '../simulation/Validation';

/** Structural validation of untrusted project files. Unknown keys are dropped; bad values are refused. */
type Check<T> = (v: unknown, path: string) => T;
class SchemaError extends Error {}
const fail = (path: string, what: string): never => { throw new SchemaError(`${path}: ${what}`); };

const num = (lo = -Infinity, hi = Infinity): Check<number> => (v, p) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fail(p, `expected a number in [${lo}, ${hi}]`));
const int = (lo: number, hi: number): Check<number> => (v, p) => (Number.isInteger(num(lo, hi)(v, p)) ? (v as number) : fail(p, 'expected an integer'));
const str = (max = 200): Check<string> => (v, p) => (typeof v === 'string' && v.length <= max ? v : fail(p, `expected text up to ${max} characters`));
const bool: Check<boolean> = (v, p) => (typeof v === 'boolean' ? v : fail(p, 'expected true or false'));
const one = <T extends string | number>(...opts: T[]): Check<T> => (v, p) => (opts.includes(v as T) ? (v as T) : fail(p, `expected one of ${opts.join(', ')}`));
const arr = <T>(item: Check<T>, max: number): Check<T[]> => (v, p) => {
  if (!Array.isArray(v)) return fail(p, 'expected a list');
  if (v.length > max) return fail(p, `more than ${max} items`);
  return v.map((x, i) => item(x, `${p}[${i}]`));
};
const opt = <T>(c: Check<T>): Check<T | undefined> => (v, p) => (v === undefined || v === null ? undefined : c(v, p));
const obj = <T extends object>(shape: { [K in keyof T]-?: Check<T[K]> }): Check<T> => (v, p) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail(p, 'expected an object');
  const out = {} as T;
  for (const k of Object.keys(shape) as (keyof T & string)[]) {
    const x = shape[k](Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined, p ? `${p}.${k}` : k);
    if (x !== undefined) out[k] = x;
  }
  return out;
};

const id = str(64);
const node = obj<NetNode>({
  id, kind: one(...CATALOG.map((c) => c.kind)), name: str(40), nodeId: int(1, 65535), x: num(-1e6, 1e6), y: num(-1e6, 1e6), powered: bool, groupId: opt(id),
  radio: opt(obj({
    channel: int(0, 125), dataRate: one('250K', '1M', '2M'), txPower: one(-18, -12, -6, 0), crc: one(0, 8, 16), addressWidth: one(3, 4, 5),
    autoAck: bool, ard: int(250, 4000), arc: int(0, 15), payloadSize: int(1, 32), dynamicPayload: bool, ackPayload: bool, txAddress: str(10),
    pipes: arr(obj({ enabled: bool, address: str(10) }), 6), mode: one('TX', 'RX', 'TRX'),
  })),
  hardware: opt(obj({
    moduleType: one('nRF24L01', 'nRF24L01+', 'nRF24L01+PA/LNA'), antennaGainDbi: num(-10, 24), supplyVoltage: num(0, 10), spiMhz: num(0.01, 100),
    cePin: int(0, 48), csnPin: int(0, 48), acceptBroadcast: bool, ackPayloadText: str(64),
  })),
  generator: opt(obj({
    enabled: bool, trigger: one('periodic', 'on-change', 'random'), intervalMs: num(0.1, 3_600_000), changeThreshold: num(0, 1e9),
    format: one('json', 'compact-json', 'float32', 'text', 'hex', 'random-bytes'), literal: str(500), sizeBytes: int(1, 32),
    fields: arr(obj({ key: str(32), kind: one('constant', 'random', 'sensor', 'sine', 'counter', 'boolean'), base: num(-1e12, 1e12), spread: num(-1e12, 1e12), periodS: num(0.001, 1e9), decimals: int(0, 6) }), 16),
    destination: one('links', 'address', 'broadcast'),
  })),
  script: opt(obj({ enabled: bool, source: str(100_000), loopIntervalMs: num(1, 3_600_000) })),
  analyzer: opt(obj({ allChannels: bool, channel: int(0, 125) })),
});
const network = obj<Network>({
  nodes: arr(node, 500),
  edges: arr(obj({ id, kind: one('wire', 'rf'), source: id, target: id, address: opt(str(10)), pipe: opt(int(0, 5)) }), 5000),
  groups: arr(obj({ id, name: str(60) }), 200),
  environment: obj({
    preset: one('free-space', 'outdoor', 'office', 'indoor', 'custom'), pathLossExponent: num(1, 8), shadowingSigmaDb: num(0, 20), fadingSigmaDb: num(0, 20), noiseRiseDb: num(0, 60),
    forcedLossPct: num(0, 100), metersPerPixel: num(0.0001, 100), broadcastAddress: str(10),
    wifi: obj({ enabled: bool, wifiChannel: int(1, 13), powerDbm: num(-120, 0), duty: num(0, 1) }), seed: int(0, 2 ** 31),
  }),
  timeline: arr(obj({ id, atMs: num(0, 1e9), nodeId: id, action: one('power_off', 'power_on', 'set_channel'), value: opt(int(0, 125)) }), 500),
});
const projectFile = obj<ProjectFile>({ format: one('nrf24-network-simulator'), version: one(1), name: str(120), network });

function checkReferences(net: Network) {
  const ids = new Set<string>();
  for (const n of net.nodes) {
    if (ids.has(n.id)) fail('network.nodes', `duplicate id "${n.id}"`);
    ids.add(n.id);
    const hasRadio = catalogEntry(n.kind).hasRadio;
    if (hasRadio !== !!n.radio || hasRadio !== !!n.hardware) fail(`node "${n.name}"`, hasRadio ? 'radio settings are missing' : 'this type cannot have a radio');
    if ((hasRadio || isBoard(n.kind)) && !n.script) fail(`node "${n.name}"`, 'script settings are missing');
    if ((hasRadio || n.kind === 'sensor') && !n.generator) fail(`node "${n.name}"`, 'generator settings are missing');
    if (n.kind === 'analyzer' && !n.analyzer) fail(`node "${n.name}"`, 'analyzer settings are missing');
    if (n.groupId && !net.groups.some((g) => g.id === n.groupId)) fail(`node "${n.name}"`, 'unknown group');
  }
  const byId = new Map(net.nodes.map((n) => [n.id, n]));
  const edges = net.edges;
  net.edges = [];
  for (const e of edges) {
    const a = byId.get(e.source), b = byId.get(e.target);
    if (!a || !b) throw new SchemaError(`edge "${e.id}": points to a missing node`);
    // Re-adding the edges one by one enforces the same rules as drawing them.
    const kind = edgeKindFor(net, a, b);
    if (kind !== e.kind) fail(`edge "${e.id}"`, 'these nodes cannot be connected this way');
    if (e.kind === 'rf' && !/^([0-9a-f]{2}){3,5}$/i.test(e.address ?? '')) fail(`edge "${e.id}"`, 'invalid address');
    net.edges.push(e);
  }
  for (const t of net.timeline) if (!ids.has(t.nodeId)) fail('network.timeline', 'points to a missing node');
}

export type ParseResult = { ok: true; project: ProjectFile } | { ok: false; error: string };

export function parseProject(input: unknown): ParseResult {
  try {
    const project = projectFile(input, '');
    checkReferences(project.network);
    // Register-level errors are allowed in a saved draft, but pipes must exist for the UI to work.
    const structural = validateNetwork(project.network).find((i) => i.code === 'V_PIPES');
    if (structural) return { ok: false, error: 'radio.pipes: expected 6 pipes' };
    return { ok: true, project };
  } catch (e) {
    if (e instanceof SchemaError) return { ok: false, error: e.message };
    throw e;
  }
}
export function parseProjectText(text: string): ParseResult {
  let data: unknown;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, error: `Not valid JSON: ${(e as Error).message}` }; }
  return parseProject(data);
}
export const toProjectFile = (name: string, network: Network): ProjectFile => ({ format: 'nrf24-network-simulator', version: 1, name, network });
