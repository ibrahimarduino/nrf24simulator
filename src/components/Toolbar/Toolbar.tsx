import { Download, FilePlus2, FlaskConical, FolderOpen, Library as Shelf, Pause, Play, Redo2, RotateCcw, Save, SaveAll, Settings, SkipForward, Square, StepForward, Undo2, Upload } from 'lucide-react';
import { exportProject, importProject, newProject, saveProject } from '../../services/projects';
import { simulate } from '../../services/simulationClient';
import { useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { Button, IconButton, Ltr, Select } from '../common/ui';

export const SPEEDS = [0.001, 0.01, 0.1, 0.5, 1, 2, 5, 10, 50, 100];
export const formatTime = (us: number) => `${Math.floor(us / 60e6).toString().padStart(2, '0')}:${((us / 1e6) % 60).toFixed(3).padStart(6, '0')}`;

export function Toolbar() {
  const t = useT(), set = useUi((s) => s.set), lang = useUi((s) => s.lang);
  const name = useProject((s) => s.name), dirty = useProject((s) => s.dirty), canUndo = useProject((s) => s.past.length > 0), canRedo = useProject((s) => s.future.length > 0), empty = useProject((s) => !s.network.nodes.length);
  const { status, ready, timeUs, speed, effectiveSpeed } = useSim();
  const flip = lang === 'ar' ? '-scale-x-100' : '';
  const lagging = status === 'running' && effectiveSpeed > 0 && effectiveSpeed < speed * 0.85;
  return (
    <header className="flex items-center gap-0.5 h-12 px-2 border-b border-line bg-panel overflow-x-auto shrink-0" role="toolbar">
      <IconButton label={`${t('newProject')} (Ctrl+N)`} onClick={newProject}><FilePlus2 size={17} /></IconButton>
      <IconButton label={`${t('openProject')} (Ctrl+O)`} onClick={() => set({ dialog: { type: 'projects' } })}><FolderOpen size={17} /></IconButton>
      <IconButton label={`${t('save')} (Ctrl+S)`} onClick={() => void saveProject()}><Save size={17} /></IconButton>
      <IconButton label={`${t('saveAs')} (Ctrl+Shift+S)`} onClick={() => set({ dialog: { type: 'saveAs' } })}><SaveAll size={17} /></IconButton>
      <IconButton label={t('importNet')} onClick={() => void importProject()}><Upload size={17} /></IconButton>
      <IconButton label={t('exportNet')} onClick={() => void exportProject()}><Download size={17} /></IconButton>
      <span className="toolbar-sep" />
      <IconButton label={`${t('undo')} (Ctrl+Z)`} disabled={!canUndo} onClick={() => useProject.getState().undo()}><Undo2 size={17} className={flip} /></IconButton>
      <IconButton label={`${t('redo')} (Ctrl+Y)`} disabled={!canRedo} onClick={() => useProject.getState().redo()}><Redo2 size={17} className={flip} /></IconButton>
      <span className="toolbar-sep" />
      {status === 'running'
        ? <Button data-testid="pause" onClick={() => simulate({ type: 'pause' })}><Pause size={15} />{t('pause')}</Button>
        : <Button variant="primary" data-testid="start" disabled={!ready || empty} onClick={() => simulate({ type: 'start' })}><Play size={15} />{t(status === 'paused' ? 'resume' : 'start')}</Button>}
      <IconButton label={`${t('stop')} (Shift+F5)`} data-testid="stop" disabled={status === 'stopped'} onClick={() => simulate({ type: 'stop' })}><Square size={16} /></IconButton>
      <IconButton label={t('reset')} data-testid="reset" disabled={!ready} onClick={() => simulate({ type: 'reset' })}><RotateCcw size={16} /></IconButton>
      <IconButton label={`${t('stepPacket')} (F10)`} data-testid="step-packet" disabled={!ready || empty || status === 'running'} onClick={() => simulate({ type: 'step', unit: 'packet' })}><SkipForward size={16} /></IconButton>
      <IconButton label={`${t('stepEvent')} (F11)`} disabled={!ready || empty || status === 'running'} onClick={() => simulate({ type: 'step', unit: 'event' })}><StepForward size={16} /></IconButton>
      <div className="w-40 mx-1 shrink-0"><Select label={t('speed')} value={speed} options={SPEEDS.map((s) => [s, `\u2066${s}×\u2069 ${s < 1 ? t('slowMotion') : s === 1 ? t('realTime') : t('accelerated')}`] as const)} onChange={(value) => { useSim.setState({ speed: value }); simulate({ type: 'speed', value }); }} /></div>
      <span className="font-mono tabular-nums px-1" data-testid="clock"><Ltr>{formatTime(timeUs)}</Ltr></span>
      <span className="text-muted whitespace-nowrap" data-testid="status">{lagging ? t('actualSpeed', { x: effectiveSpeed.toFixed(effectiveSpeed < 10 ? 1 : 0) }) : t(status)}</span>
      <div className="flex-1 min-w-3" />
      <span className="truncate max-w-52 font-semibold" dir="auto">{name}</span>{dirty && <span className="text-muted whitespace-nowrap">· {t('unsaved')}</span>}
      <div className="flex-1 min-w-3" />
      <Button className="border-transparent! bg-transparent!" onClick={() => set({ dialog: { type: 'scenarios' } })}><Shelf size={16} />{t('scenarios')}</Button>
      <Button className="border-transparent! bg-transparent!" onClick={() => set({ dialog: { type: 'bench' } })}><FlaskConical size={16} />{t('testBench')}</Button>
      <IconButton label={t('settings')} onClick={() => set({ dialog: { type: 'settings' } })}><Settings size={17} /></IconButton>
    </header>
  );
}
