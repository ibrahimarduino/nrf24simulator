import { TestBench } from '../simulation/testbench/TestBench';
import { createScriptRuntime } from '../simulation/scripting/QuickJsRuntime';
import type { BenchCommand, BenchMessage } from '../types/testbench';

const post = (m: BenchMessage) => self.postMessage(m);
self.onmessage = async (ev: MessageEvent<BenchCommand>) => {
  try {
    let last = 0;
    const bench = new TestBench(await createScriptRuntime(), (v) => { if (v - last > 0.01) { last = v; post({ type: 'progress', value: v }); } });
    post({ type: 'done', report: await bench.execute(ev.data) });
  } catch (e) { post({ type: 'error', message: (e as Error).message }); }
};
