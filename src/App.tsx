import { useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, X } from 'lucide-react';
import { buildDemoProject } from '../scenarios';
import { Canvas } from './components/Canvas/Canvas';
import { Dashboard } from './components/Dashboard/Dashboard';
import { AnalyzerPanel, LinksPanel, ProblemsPanel, SerialPanel, useIssues } from './components/Dashboard/Panels';
import { Dialogs } from './components/Dialogs/Dialogs';
import { PacketInspector } from './components/PacketInspector/PacketInspector';
import { Inspector } from './components/Settings/Inspector';
import { Library } from './components/Sidebar/Library';
import { Toolbar } from './components/Toolbar/Toolbar';
import { IconButton } from './components/common/ui';
import { useShortcuts } from './hooks/useShortcuts';
import { tNow, useT } from './i18n';
import { api, guarded, restoreLast } from './services/projects';
import { connectSimulation } from './services/simulationClient';
import { useProject } from './store/project';
import { preferencesOf, useUi, type Panel, type Preferences } from './store/ui';

const PREFS = 'preferences';
/** Loads preferences and the last project, then keeps preferences stored. */
async function boot() {
  const raw = await api().settings.get(PREFS);
  if (raw) { try { const p = JSON.parse(raw) as Partial<Preferences>; useUi.getState().set(preferencesOf({ ...useUi.getState(), ...p })); } catch { /* unreadable preferences: keep defaults */ } }
  const restored = useUi.getState().reopenLast && (await guarded(restoreLast));
  // First start: show something that works.
  if (!restored) useProject.getState().load(null, raw ? tNow('untitled') : tNow('loadDemo'), raw ? useProject.getState().network : buildDemoProject());
  let last = JSON.stringify(preferencesOf(useUi.getState()));
  await api().settings.set(PREFS, last);
  return useUi.subscribe((s) => { const next = JSON.stringify(preferencesOf(s)); if (next !== last) { last = next; void api().settings.set(PREFS, next); } });
}

export function App() {
  const t = useT(), { lang, theme, toasts, dismiss } = useUi(), dirty = useProject((s) => s.dirty), [ready, setReady] = useState(false), started = useRef(false);
  useShortcuts();
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.documentElement.dataset.theme = theme; document.title = t('appName'); }, [lang, theme, t]);
  useEffect(() => { window.nrf?.app.setDirty(dirty, lang); }, [dirty, lang]);
  useEffect(() => {
    if (!window.nrf || started.current) return;
    started.current = true;
    void guarded(boot).then(() => setReady(true));
  }, []);
  useEffect(() => (ready ? connectSimulation() : undefined), [ready]);
  if (!window.nrf) return <div className="h-full grid place-items-center">{t('needsElectron')}</div>;
  if (!ready) return null;
  return (
    <ReactFlowProvider>
      <div className="h-full flex flex-col"><Toolbar /><div className="flex-1 min-h-0 flex"><Library /><Workspace /><Inspector /></div></div>
      <Dialogs />
      <div className="fixed bottom-4 start-4 z-[9998] space-y-2 max-w-md" role="status" popover="manual" ref={(el) => { if (el && toasts.length) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } }}
        style={{ background: 'transparent', border: 0, padding: 0, margin: 0, inset: 'auto', bottom: 16, insetInlineStart: 16, color: 'var(--fg)' }}>
        {toasts.map((x) => <div key={x.id} className="flex items-start gap-3 rounded border border-line bg-raised ps-3 pe-1.5 py-1.5 shadow-lg" style={{ borderInlineStart: `3px solid var(--${x.kind === 'error' ? 'bad' : 'ok'})` }}><span className="flex-1 leading-5 py-1 break-words min-w-0">{x.text}</span><button type="button" className="icon-btn size-7!" aria-label={t('close')} onClick={() => dismiss(x.id)}><X size={14} /></button></div>)}
      </div>
    </ReactFlowProvider>
  );
}

const PANELS: Panel[] = ['packets', 'dashboard', 'links', 'serial', 'analyzer', 'problems'];
const VIEW = { packets: PacketInspector, dashboard: Dashboard, links: LinksPanel, serial: SerialPanel, analyzer: AnalyzerPanel, problems: ProblemsPanel };
function Workspace() {
  const t = useT(), { panel, panelSize, set } = useUi(), issues = useIssues().length, View = VIEW[panel];
  return (
    <main className="flex-1 min-w-0 flex flex-col">
      <div className={panelSize === 'max' ? 'hidden' : 'flex-1 min-h-0'}><Canvas /></div>
      <section className={`border-t border-line bg-panel flex flex-col ${panelSize === 'max' ? 'flex-1 min-h-0' : panelSize === 'normal' ? 'h-[38%] min-h-52' : ''}`}>
        <div className="flex items-center h-9 shrink-0 border-b border-line px-1"><div role="tablist" className="flex flex-1 min-w-0 overflow-x-auto">{PANELS.map((p) => <button key={p} type="button" role="tab" data-testid={`panel-${p}`} aria-selected={p === panel && panelSize !== 'closed'} className="tab" onClick={() => set({ panel: p, panelSize: panelSize === 'closed' ? 'normal' : panelSize })}>{t(`p_${p}`)}{p === 'problems' && issues > 0 && ` (${issues})`}</button>)}</div>
          <IconButton label={t(panelSize === 'max' ? 'restore' : 'maximize')} onClick={() => set({ panelSize: panelSize === 'max' ? 'normal' : 'max' })}>{panelSize === 'max' ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</IconButton>
          <IconButton label={t(panelSize === 'closed' ? 'expand' : 'collapse')} onClick={() => set({ panelSize: panelSize === 'closed' ? 'normal' : 'closed' })}>{panelSize === 'closed' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</IconButton></div>
        {panelSize !== 'closed' && <div className="flex-1 min-h-0"><View /></div>}
      </section>
    </main>
  );
}
