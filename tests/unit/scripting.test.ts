import { beforeAll, describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/catalog';
import { createScriptRuntime } from '../../src/simulation/scripting/QuickJsRuntime';
import type { ScriptRuntime } from '../../src/simulation/scripting/types';
import { engineFor, pair } from '../helpers';

let scripts: ScriptRuntime;
beforeAll(async () => { scripts = await createScriptRuntime(); });
function run(txSource: string, rxSource = '', seconds = 3) {
  const { net, tx, rx } = pair(10);
  tx.name = 'NODE1'; rx.name = 'NODE2';
  tx.script = { enabled: true, source: txSource, loopIntervalMs: 100 };
  if (rxSource) rx.script = { enabled: true, source: rxSource, loopIntervalMs: 10 };
  const e = engineFor(net, { scripts });
  e.runUntil(seconds * 1e6);
  const states = e.nodeStates(), logs = e.packets.allLogs();
  e.dispose();
  return { e, tx: states[0], rx: states[1], logs, t: e.packets.totals };
}
const send = (body: string) => `function setup(radio){ radio.openWritingPipe("NODE2"); } function loop(radio){ ${body} }`;

describe('virtual API', () => {
  it('runs the example from the specification', () => {
    const r = run(`function setup(radio) { radio.setChannel(76); radio.setDataRate("1Mbps"); radio.openWritingPipe("NODE2"); }
      function loop(radio) { radio.write({ temperature: 25, humidity: 60 }); }`);
    expect(r.tx.scriptError).toBeNull(); expect(r.t.completed).toBeGreaterThan(20); expect(r.t.success).toBe(r.t.completed);
    expect(r.logs.some((l) => l.level === 'rx' && l.text.includes('{"temperature":25,"humidity":60}'))).toBe(true);
  });
  it('lets a script receive and reply', () => {
    const r = run(`function setup(radio){ radio.openWritingPipe("NODE2"); radio.openReadingPipe(1, "A1A1A1A101"); }
      function loop(radio){ while (radio.available()) radio.read(); radio.stopListening(); radio.write("ping"); radio.startListening(); delay(50); }
      `, `function setup(radio){ radio.startListening(); }
      function loop(radio){ while (radio.available()) { const m = radio.read(); radio.stopListening(); radio.openWritingPipe("A1A1A1A101"); radio.write("re:" + m); radio.startListening(); } }`);
    expect([r.tx.scriptError, r.rx.scriptError]).toEqual([null, null]);
    expect(r.tx.received).toBeGreaterThan(10);
    expect(r.logs.some((l) => l.nodeId === 'tx' && l.text.includes('re:ping'))).toBe(true);
  });
  it('blocks on write and delay in simulated time', () => {
    const r = run(send('radio.write("a"); delay(250); radio.write("b"); delay(250);'), '', 2.1);
    expect(r.t.completed).toBeGreaterThanOrEqual(8); expect(r.t.completed).toBeLessThanOrEqual(9);
  });
  it('reads wired sensors through a board', () => {
    const { net, tx } = pair(10); tx.script!.enabled = false;
    const uno = createNode('arduino_uno', 9, 0, 0, 'uno'), s = createNode('sensor', 8, 0, 0, 's');
    uno.script = { enabled: true, loopIntervalMs: 100, source: 'function loop(radio){ const t = sensors.read("temperature"); if (t !== undefined) radio.write({t}); delay(200); }' };
    s.generator!.intervalMs = 100; net.nodes.push(uno, s);
    net.edges.push({ id: '1', kind: 'wire', source: 'uno', target: 'tx' }, { id: '2', kind: 'wire', source: 's', target: 'uno' });
    const e = engineFor(net, { scripts }); e.runUntil(3e6);
    expect(e.packets.totals.success).toBeGreaterThan(5); e.dispose();
  });
});

describe('sandbox', () => {
  const error = (body: string) => run(send(body), '', 0.5).tx.scriptError;
  it('stops infinite loops', () => { const t = Date.now(); expect(error('while(true){}')).toMatch(/exceeded/); expect(Date.now() - t).toBeLessThan(2000); });
  it('limits memory', () => { expect(error('const a=[]; while(true) a.push(new Array(10000).fill(1));')).toMatch(/memory|exceeded/i); });
  it('limits recursion', () => { expect(error('(function f(){ f(); })();')).toBeTruthy(); });
  it('exposes no host objects', () => {
    const r = run(send('console.log([typeof process, typeof require, typeof fetch, typeof window, typeof self, typeof postMessage, typeof WebAssembly].join()); delay(1000);'), '', 0.5);
    expect(r.logs.find((l) => l.level === 'info')!.text).toBe(new Array(7).fill('undefined').join());
  });
  it('keeps nodes isolated from each other', () => {
    const r = run(send('globalThis.x = 1; delay(100);'), 'function loop(radio){ console.log("x=" + typeof globalThis.x); delay(500); }', 0.9);
    expect(r.logs.some((l) => l.text === 'x=undefined')).toBe(true); expect(r.logs.some((l) => l.text === 'x=number')).toBe(false);
  });
  it('reports syntax errors, oversize payloads and bad settings', () => {
    expect(error('let = (;')).toMatch(/SyntaxError/); expect(error('radio.write("x".repeat(33));')).toMatch(/33 bytes/);
    expect(error('radio.setChannel(200);')).toMatch(/0-125/); expect(error('radio.setPayloadSize(99);')).toMatch(/V_PAYLOAD_SIZE/);
  });
  it('survives tampering with the bridge', () => {
    const r = run('globalThis.__run = () => "junk"; JSON.stringify = () => "junk"; function loop(radio){ radio.write("ok"); }', '', 0.5);
    expect(r.t.success).toBeGreaterThan(0);
  });
});
