import type { NrfApi, ProjectKind } from '../types/ipc';
import type { Network } from '../types/network';
import { emptyNetwork } from '../nodes/catalog';
import { useProject } from '../store/project';
import { useSim } from '../store/simulation';
import { useUi } from '../store/ui';
import { tNow } from '../i18n';
import { toProjectFile } from './projectSchema';

declare global { interface Window { nrf?: NrfApi } }
export const api = () => window.nrf!;
const LAST = 'lastProjectId';

/** Runs an operation and shows any failure to the user. */
export async function guarded<T>(run: () => Promise<T>): Promise<T | undefined> {
  try { return await run(); } catch (e) {
    // Electron prefixes errors with the channel name, which means nothing to users.
    useUi.getState().toast('error', tNow('opFailed', { error: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }));
    return undefined;
  }
}

/** Asks before unsaved work would be lost. */
export function confirmDiscard(run: () => void) {
  if (!useProject.getState().dirty) return run();
  useUi.getState().set({ dialog: { type: 'confirm', message: tNow('confirmDiscard'), action: tNow('continue'), run } });
}

export const newProject = () => confirmDiscard(() => { useProject.getState().load(null, tNow('untitled'), emptyNetwork()); void api().settings.set(LAST, ''); });
export const loadNetwork = (name: string, network: Network) => confirmDiscard(() => {
  useProject.getState().load(null, name, network, true);
  useUi.getState().set({ dialog: null });
  useUi.getState().toast('info', tNow('loaded', { name }));
});

export async function openStored(id: number, asCopy = false) {
  const p = await guarded(() => api().projects.get(id));
  if (!p) return;
  confirmDiscard(() => {
    useProject.getState().load(asCopy ? null : id, p.name, p.network, asCopy);
    useUi.getState().set({ dialog: null });
    if (!asCopy) void api().settings.set(LAST, String(id));
  });
}
export async function restoreLast(): Promise<boolean> {
  const id = Number(await api().settings.get(LAST));
  if (!id) return false;
  const p = await api().projects.get(id);
  if (p) useProject.getState().load(id, p.name, p.network);
  return !!p;
}

export async function saveProject(as?: { name: string; kind: ProjectKind }) {
  const s = useProject.getState();
  if (!as && s.id === null) { useUi.getState().set({ dialog: { type: 'saveAs' } }); return; }
  const kind = as?.kind ?? 'project', name = as?.name ?? s.name;
  const id = await guarded(() => api().projects.save({ id: as ? null : s.id, kind, project: toProjectFile(name, s.network) }));
  if (id === undefined) return;
  // Saving a template or scenario does not change which project is open.
  if (kind === 'project') { useProject.getState().markSaved(id, name, s.network); void api().settings.set(LAST, String(id)); }
  useUi.getState().toast('info', tNow('saved'));
}

export async function exportText(name: string, extension: 'json' | 'csv', content: string) {
  const r = await guarded(() => api().files.saveText({ name, extension, content }));
  if (r?.ok) useUi.getState().toast('info', tNow('exported', { path: r.path }));
  else if (r && !r.canceled) useUi.getState().toast('error', tNow('opFailed', { error: r.error ?? '' }));
}
export const exportProject = () => { const s = useProject.getState(); return exportText(s.name, 'json', JSON.stringify(toProjectFile(s.name, s.network), null, 2)); };
export const importProject = () => guarded(async () => {
  const r = await api().files.openProject();
  if (r.ok) loadNetwork(r.project.name, r.project.network);
  else if (!r.canceled) useUi.getState().toast('error', tNow('importFailed', { error: r.error ?? '' }));
});
export async function saveRun() {
  const { totals, timeUs, packets } = useSim.getState();
  if (!totals) return;
  const id = await guarded(() => api().runs.save({ projectName: useProject.getState().name, durationUs: timeUs, totals, packets: packets.filter((p) => p.completedUs !== null) }));
  if (id !== undefined) useUi.getState().toast('info', tNow('savedRun'));
}
