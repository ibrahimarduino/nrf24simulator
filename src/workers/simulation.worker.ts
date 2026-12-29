import { createScriptRuntime } from '../simulation/scripting/QuickJsRuntime';
import type { WorkerCommand, WorkerMessage } from '../types/simulation';
import { SimulationController } from './SimulationController';

const post = (m: WorkerMessage) => self.postMessage(m);
const queue: WorkerCommand[] = [];
let controller: SimulationController | null = null;

function run(c: WorkerCommand) {
  try { controller!.handle(c); } catch (e) { post({ type: 'error', message: (e as Error).message }); }
}
self.onmessage = (ev: MessageEvent<WorkerCommand>) => { if (controller) run(ev.data); else queue.push(ev.data); };

createScriptRuntime()
  .catch((e: Error) => { post({ type: 'error', message: `Script sandbox unavailable: ${e.message}` }); return undefined; })
  .then((scripts) => { controller = new SimulationController(scripts, post); post({ type: 'ready' }); queue.splice(0).forEach(run); });
