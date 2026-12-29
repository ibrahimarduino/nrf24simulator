import { create } from 'zustand';

export type Lang = 'ar' | 'en';
export type Theme = 'dark' | 'light';
export type Panel = 'packets' | 'dashboard' | 'links' | 'serial' | 'analyzer' | 'problems';
export type Dialog =
  | { type: 'node'; id: string } | { type: 'send'; id: string } | { type: 'projects' } | { type: 'scenarios' }
  | { type: 'bench' } | { type: 'settings' } | { type: 'saveAs' }
  | { type: 'confirm'; message: string; action: string; run: () => void };
export interface Toast { id: number; kind: 'info' | 'error'; text: string }
export interface Preferences { lang: Lang; theme: Theme; grid: boolean; snap: boolean; minimap: boolean; coverage: boolean; showLinks: boolean; reopenLast: boolean; sidebarOpen: boolean }

interface UiState extends Preferences {
  panel: Panel; panelSize: 'closed' | 'normal' | 'max';
  dialog: Dialog | null; toasts: Toast[]; serialFilter: string;
  set: (p: Partial<Preferences & Pick<UiState, 'panel' | 'panelSize' | 'dialog' | 'serialFilter'>>) => void;
  toast: (kind: Toast['kind'], text: string) => void;
  dismiss: (id: number) => void;
}
let nextToast = 1;
export const useUi = create<UiState>((set) => ({
  lang: 'en', theme: 'dark', grid: true, snap: true, minimap: true, coverage: true, showLinks: true, reopenLast: true, sidebarOpen: true,
  panel: 'packets', panelSize: 'normal', dialog: null, toasts: [], serialFilter: '',
  set: (p) => set(p),
  toast: (kind, text) => {
    const id = nextToast++;
    set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text).slice(-2), { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 8000 : 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
export const preferencesOf = ({ lang, theme, grid, snap, minimap, coverage, showLinks, reopenLast, sidebarOpen }: Preferences): Preferences => ({ lang, theme, grid, snap, minimap, coverage, showLinks, reopenLast, sidebarOpen });
