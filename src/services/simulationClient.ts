import type { WorkerCommand, WorkerMessage } from '../types/simulation';
import { useProject } from '../store/project';
import { useSim } from '../store/simulation';
import { useUi } from '../store/ui';
import { tNow } from '../i18n';

let worker: Worker | null = null;
export const simulate = (c: WorkerCommand) => worker?.postMessage(c);

/** Starts the simulation worker and keeps it in step with the project. Returns a cleanup function. */
export function connectSimulation(): () => void {
  const w = new Worker(new URL('../workers/simulation.worker.ts', import.meta.url), { type: 'module' });
  worker = w;
  w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
    const m = ev.data;
    if (m.type === 'snapshot') useSim.getState().ingest(m.snapshot, m.full);
    else if (m.type === 'ready') useSim.setState({ ready: true });
    else useUi.getState().toast('error', tNow(m.message));
  };
  w.onerror = (e) => useUi.getState().toast('error', tNow('opFailed', { error: e.message }));
  simulate({ type: 'load', network: useProject.getState().network });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = useProject.subscribe((s, old) => {
    if (s.network === old.network && s.generation === old.generation) return;
    clearTimeout(timer);
    if (s.generation !== old.generation) simulate({ type: 'load', network: s.network });
    // Dragging produces many edits per second; send the latest one.
    else timer = setTimeout(() => simulate({ type: 'update', network: useProject.getState().network }), 40);
  });
  return () => { clearTimeout(timer); unsubscribe(); w.terminate(); worker = null; };
}
