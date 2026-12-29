import { useEffect } from 'react';
import { newProject, saveProject } from '../services/projects';
import { simulate } from '../services/simulationClient';
import { useProject } from '../store/project';
import { useSim } from '../store/simulation';
import { useUi } from '../store/ui';
import { tNow } from '../i18n';

/** Global keyboard shortcuts. Inactive while a dialog is open or text is being typed. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState(), p = useProject.getState(), sim = useSim.getState();
      if (ui.dialog) return;
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable=true]');
      const mod = e.ctrlKey || e.metaKey;
      const key = `${mod ? 'mod+' : ''}${e.shiftKey ? 'shift+' : ''}${e.code.replace(/^Key/, '').toLowerCase()}`;
      const canRun = sim.ready && p.network.nodes.length > 0;
      const always: Record<string, () => void> = {
        'mod+n': newProject, 'mod+o': () => ui.set({ dialog: { type: 'projects' } }), 'mod+s': () => void saveProject(), 'mod+shift+s': () => ui.set({ dialog: { type: 'saveAs' } }),
        f5: () => { if (canRun) simulate({ type: sim.status === 'running' ? 'pause' : 'start' }); }, 'shift+f5': () => simulate({ type: 'stop' }),
        f10: () => { if (canRun) simulate({ type: 'step', unit: 'packet' }); }, f11: () => { if (canRun) simulate({ type: 'step', unit: 'event' }); },
      };
      const editing: Record<string, () => void> = {
        'mod+z': p.undo, 'mod+y': p.redo, 'mod+shift+z': p.redo, 'mod+c': p.copy, 'mod+v': p.paste, 'mod+d': () => { p.copy(); p.paste(); }, 'mod+a': () => p.select(p.network.nodes.map((n) => n.id)),
        'mod+g': () => p.group(`${tNow('group')} ${p.network.groups.length + 1}`), 'mod+shift+g': p.ungroup, delete: p.removeSelected, backspace: p.removeSelected, escape: () => p.select([]),
      };
      const run = always[key] ?? (typing ? undefined : editing[key]);
      if (!run) return;
      // Leave copying selected text (logs, packet details) to the browser.
      if (key === 'mod+c' && getSelection()?.toString()) return;
      e.preventDefault(); run();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}
