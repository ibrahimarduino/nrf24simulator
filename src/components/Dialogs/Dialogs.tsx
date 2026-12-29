import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SCENARIOS, buildDemoProject } from '../../../scenarios';
import type { ProjectKind, ProjectSummary, RunSummary, VersionSummary } from '../../types/ipc';
import type { TimelineAction, TimelineEvent } from '../../types/network';
import type { SendTarget } from '../../types/simulation';
import { parseHex, textToBytes } from '../../utils/bytes';
import { packetsToCsv } from '../../services/export';
import { api, confirmDiscard, exportText, guarded, loadNetwork, openStored, saveProject } from '../../services/projects';
import { simulate } from '../../services/simulationClient';
import { nodeName, uid, useProject } from '../../store/project';
import { useSim } from '../../store/simulation';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { Button, Empty, Field, IconButton, Ltr, Modal, NumberInput, Select, Tabs, TextInput, Toggle } from '../common/ui';
import { NodeSettings } from '../Settings/NodeSettings';
import { formatTime } from '../Toolbar/Toolbar';
import { TestBenchDialog } from './TestBenchDialog';

export function Dialogs() {
  const d = useUi((s) => s.dialog), t = useT(), close = () => useUi.getState().set({ dialog: null });
  if (!d) return null;
  switch (d.type) {
    case 'node': return <NodeSettings key={d.id} id={d.id} />;
    case 'send': return <SendDialog id={d.id} />;
    case 'projects': return <ProjectsDialog />;
    case 'scenarios': return <ScenariosDialog />;
    case 'bench': return <TestBenchDialog />;
    case 'settings': return <SettingsDialog />;
    case 'saveAs': return <SaveAsDialog />;
    case 'confirm': return <Modal key="confirm" size="sm" title={t('appName')} onClose={close} footer={<><span className="flex-1" /><Button onClick={close}>{t('cancel')}</Button><Button variant="danger" data-testid="confirm" onClick={() => { close(); d.run(); }}>{d.action}</Button></>}><p className="leading-6">{d.message}</p></Modal>;
  }
}
const useClose = () => () => useUi.getState().set({ dialog: null });
const localDate = (iso: string, lang: string) => new Date(iso).toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

function SendDialog({ id }: { id: string }) {
  const t = useT(), close = useClose(), nodes = useProject((s) => s.network.nodes), stopped = useSim((s) => s.status === 'stopped');
  const src = nodes.find((n) => n.id === id)!, others = nodes.filter((n) => n.radio && n.id !== id);
  const [kind, setKind] = useState<SendTarget['type']>(others.length ? 'node' : 'broadcast'), [to, setTo] = useState(others[0]?.id ?? ''), [pipe, setPipe] = useState(1), [address, setAddress] = useState(src.radio!.txAddress);
  const [format, setFormat] = useState<'text' | 'hex'>('text'), [text, setText] = useState('{"cmd":"on"}'), [noAck, setNoAck] = useState(false);
  const bytes = format === 'text' ? textToBytes(text) : parseHex(text);
  const addressOk = /^([0-9a-f]{2}){3,5}$/i.test(address);
  const ok = !stopped && !!bytes && bytes.length >= 1 && bytes.length <= 32 && (kind !== 'address' || addressOk) && (kind !== 'node' || !!to);
  const send = () => { simulate({ type: 'send', request: { sourceId: id, payload: bytes!, noAck, target: kind === 'node' ? { type: 'node', nodeId: to, pipe } : kind === 'address' ? { type: 'address', address } : { type: 'broadcast' } } }); close(); };
  return (
    <Modal size="sm" title={`${t('sendMessage')}: ${src.name}`} onClose={close} footer={<><span className="flex-1 text-warn">{stopped && t('needRunning')}</span><Button onClick={close}>{t('cancel')}</Button><Button variant="primary" data-testid="send" disabled={!ok} onClick={send}>{t('send')}</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('sendTo')}><Select value={kind} options={(['node', 'address', 'broadcast'] as const).map((k) => [k, t(`tgt_${k}`)] as const)} onChange={setKind} /></Field>
        {kind === 'node' && <><Field label={t('tgt_node')}><Select value={to} options={others.map((n) => [n.id, n.name] as const)} onChange={setTo} /></Field><Field label={t('c_pipe')}><Select value={pipe} options={[0, 1, 2, 3, 4, 5].map((i) => [i, t('pipe', { n: i })] as const)} onChange={setPipe} /></Field></>}
        {kind === 'address' && <Field label={t('address')}><TextInput ltr maxLength={10} value={address} invalid={!addressOk} onChange={(v) => setAddress(v.toUpperCase())} /></Field>}
        <Field label={t('payloadType')}><Select value={format} options={[['text', t('text')], ['hex', 'HEX']] as const} onChange={setFormat} /></Field>
        <Field wide label={`${t('c_payload')} · ${t('sizeOf', { n: bytes?.length ?? '–' })} / 32`}><TextInput ltr value={text} invalid={!bytes || !bytes.length || bytes.length > 32} onChange={setText} /></Field>
        {kind !== 'broadcast' && <div className="col-span-2"><Toggle label={t('noAck')} value={noAck} onChange={setNoAck} /></div>}
      </div>
    </Modal>
  );
}

function SaveAsDialog() {
  const t = useT(), close = useClose(), current = useProject((s) => s.name);
  const [name, setName] = useState(current), [kind, setKind] = useState<ProjectKind>('project');
  const save = async () => { await saveProject({ name: name.trim(), kind }); close(); };
  return <Modal size="sm" title={t('saveAs')} onClose={close} footer={<><span className="flex-1" /><Button onClick={close}>{t('cancel')}</Button><Button variant="primary" data-testid="save-confirm" disabled={!name.trim()} onClick={() => void save()}>{t('save')}</Button></>}>
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}><Field label={t('name')}><TextInput autoFocus value={name} maxLength={120} invalid={!name.trim()} onChange={setName} /></Field><Field label={t('saveKind')}><Select value={kind} options={(['project', 'template', 'scenario'] as const).map((k) => [k, t(`kind_${k}`)] as const)} onChange={setKind} /></Field></form></Modal>;
}

/** Reload helper for lists stored in SQLite. */
function useStored<T>(load: () => Promise<T[]>, deps: unknown[]) {
  const [rows, setRows] = useState<T[] | null>(null), [n, setN] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { let live = true; void guarded(load).then((r) => { if (live) setRows(r ?? []); }); return () => { live = false; }; }, [...deps, n]);
  return { rows, reload: () => setN((x) => x + 1) };
}
const DeleteButton = ({ name, onDelete }: { name: string; onDelete: () => Promise<void> }) => {
  const t = useT(), [ask, setAsk] = useState(false);
  return ask ? <span className="inline-flex gap-1"><Button variant="danger" onClick={() => void guarded(onDelete)}>{t('delete')}</Button><Button onClick={() => setAsk(false)}>{t('cancel')}</Button></span> : <IconButton label={t('confirmDelete', { name })} onClick={() => setAsk(true)}><Trash2 size={15} /></IconButton>;
};

function StoredList({ kind }: { kind: ProjectKind }) {
  const t = useT(), lang = useUi((s) => s.lang), { rows, reload } = useStored(() => api().projects.list(kind), [kind]), [open, setOpen] = useState<number | null>(null);
  const remove = async (p: ProjectSummary) => {
    await api().projects.remove(p.id);
    // The open project lost its row; keep the work and let the next save create a new one.
    if (useProject.getState().id === p.id) useProject.setState({ id: null, dirty: true });
    reload();
  };
  if (!rows) return null;
  if (!rows.length) return <Empty>{t('nothingSaved')}</Empty>;
  return <ul className="divide-y divide-line">{rows.map((p) => <li key={p.id} className="py-2">
    <div className="flex items-center gap-2"><div className="flex-1 min-w-0"><div className="font-semibold truncate" dir="auto">{p.name}</div><div className="text-muted">{localDate(p.updatedAt, lang)} · {t('nodesCount', { n: p.nodeCount })}</div></div>
      {kind === 'project' && <Button onClick={() => setOpen(open === p.id ? null : p.id)}>{t('versions')}</Button>}<Button variant="primary" onClick={() => void openStored(p.id, kind !== 'project')}>{t('open')}</Button><DeleteButton name={p.name} onDelete={() => remove(p)} /></div>
    {open === p.id && <Versions project={p} />}</li>)}</ul>;
}
function Versions({ project }: { project: ProjectSummary }) {
  const t = useT(), lang = useUi((s) => s.lang), { rows } = useStored<VersionSummary>(() => api().projects.versions(project.id), [project.id]);
  const restore = async (v: VersionSummary) => {
    const p = await guarded(() => api().projects.getVersion(v.id));
    if (p) confirmDiscard(() => { useProject.getState().load(project.id, p.name, p.network, true); useUi.getState().set({ dialog: null }); });
  };
  if (!rows) return null;
  return rows.length ? <ul className="mt-2 ms-4 space-y-1">{rows.map((v) => <li key={v.id} className="flex items-center gap-2"><span className="flex-1 text-muted">{localDate(v.createdAt, lang)} · {t('nodesCount', { n: v.nodeCount })}</span><Button onClick={() => void restore(v)}>{t('open')}</Button></li>)}</ul> : <p className="mt-2 ms-4 text-muted">{t('nothingSaved')}</p>;
}
function RunList() {
  const t = useT(), lang = useUi((s) => s.lang), { rows, reload } = useStored<RunSummary>(() => api().runs.list(), []);
  if (!rows) return null;
  if (!rows.length) return <Empty>{t('nothingSaved')}</Empty>;
  return <ul className="divide-y divide-line">{rows.map((r) => <li key={r.id} className="py-2 flex items-center gap-2"><div className="flex-1 min-w-0"><div className="font-semibold truncate" dir="auto">{r.projectName}</div><div className="text-muted">{localDate(r.createdAt, lang)} · <Ltr>{formatTime(r.durationUs)}</Ltr> · {t('packetsCount', { n: r.totals.completed })} · {t('pdr')} {r.totals.completed ? ((r.totals.delivered / r.totals.completed) * 100).toFixed(1) : '–'}%</div></div>
    <Button onClick={() => void guarded(async () => exportText(`run-${r.id}`, 'csv', packetsToCsv(await api().runs.packets(r.id), nodeName)))}>{t('exportCsv')}</Button><DeleteButton name={r.projectName} onDelete={async () => { await api().runs.remove(r.id); reload(); }} /></li>)}</ul>;
}
function ProjectsDialog() {
  const t = useT(), close = useClose(), [tab, setTab] = useState<ProjectKind | 'runs'>('project');
  return <Modal title={t('projects')} onClose={close}><Tabs value={tab} onChange={setTab} tabs={[['project', t('projects')], ['template', t('templates')], ['scenario', t('myScenarios')], ['runs', t('runs')]]} />{tab === 'runs' ? <RunList /> : <StoredList key={tab} kind={tab} />}</Modal>;
}

function ScenariosDialog() {
  const t = useT(), close = useClose(), lang = useUi((s) => s.lang), [tab, setTab] = useState<'builtin' | 'mine'>('builtin');
  return <Modal size="lg" title={t('scenarios')} onClose={close}><Tabs value={tab} onChange={setTab} tabs={[['builtin', t('builtIn')], ['mine', t('myScenarios')]]} />
    {tab === 'mine' ? <StoredList kind="scenario" /> : <><Button className="mb-3" onClick={() => loadNetwork(t('loadDemo'), buildDemoProject())}>{t('loadDemo')}</Button>
      <ol className="grid grid-cols-2 gap-x-8">{SCENARIOS.map((s, i) => <li key={s.id} className="flex gap-3 py-3 border-t border-line"><span className="text-muted tabular-nums w-5 text-end">{i + 1}</span><div className="flex-1"><h3 className="font-semibold">{s.title[lang]}</h3><p className="text-muted leading-5 mt-0.5">{s.description[lang]}</p></div><Button data-testid={`scenario-${s.id}`} onClick={() => loadNetwork(s.title[lang], s.build())}>{t('load')}</Button></li>)}</ol></>}</Modal>;
}

const SHORTCUTS: [string, string][] = [['F5', 'start'], ['Shift+F5', 'stop'], ['F10', 'stepPacket'], ['F11', 'stepEvent'], ['Ctrl+N', 'newProject'], ['Ctrl+O', 'openProject'], ['Ctrl+S', 'save'], ['Ctrl+Shift+S', 'saveAs'], ['Ctrl+Z', 'undo'], ['Ctrl+Y', 'redo'], ['Ctrl+C', 'copy'], ['Ctrl+V', 'paste'], ['Ctrl+D', 'duplicate'], ['Ctrl+A', 'selectAll'], ['Ctrl+G', 'group'], ['Ctrl+Shift+G', 'ungroup'], ['Delete', 'delete']];
function SettingsDialog() {
  const t = useT(), close = useClose(), ui = useUi(), [tab, setTab] = useState<'look' | 'timeline' | 'keys'>('look');
  return <Modal title={t('settings')} onClose={close}><Tabs value={tab} onChange={setTab} tabs={[['look', t('appearance')], ['timeline', t('timeline')], ['keys', t('shortcuts')]]} />
    {tab === 'look' && <div className="grid grid-cols-2 gap-4"><Field label={t('language')}><Select value={ui.lang} options={[['en', 'English'], ['ar', 'العربية']] as const} onChange={(lang) => ui.set({ lang })} /></Field><Field label={t('theme')}><Select value={ui.theme} options={[['dark', t('dark')], ['light', t('light')]] as const} onChange={(theme) => ui.set({ theme })} /></Field><Toggle label={t('reopenLast')} value={ui.reopenLast} onChange={(reopenLast) => ui.set({ reopenLast })} /><p className="col-span-2 text-muted leading-5 border-t border-line pt-3">{t('disclaimer')}</p></div>}
    {tab === 'timeline' && <Timeline />}
    {tab === 'keys' && <dl className="grid grid-cols-2 gap-x-10 gap-y-1.5">{SHORTCUTS.map(([k, l]) => <div key={k} className="flex justify-between"><dt>{t(l)}</dt><dd className="font-mono text-muted"><Ltr>{k}</Ltr></dd></div>)}</dl>}</Modal>;
}
function Timeline() {
  const t = useT(), { nodes, timeline } = useProject((s) => s.network), radios = nodes.filter((n) => n.radio);
  const edit = (f: (l: TimelineEvent[]) => TimelineEvent[], key?: string) => useProject.getState().edit((n) => ({ ...n, timeline: f(n.timeline) }), key);
  const patch = (id: string, p: Partial<TimelineEvent>) => edit((l) => l.map((e) => (e.id === id ? { ...e, ...p } : e)), `tl:${id}`);
  return <div className="space-y-2"><p className="text-muted mb-3">{t('tip_timeline')}</p>
    {timeline.map((e) => <div key={e.id} className="flex items-end gap-2"><div className="w-24"><Field label={t('atSecond')}><NumberInput value={e.atMs / 1000} min={0} step={0.5} onChange={(v) => { if (v >= 0) patch(e.id, { atMs: v * 1000 }); }} /></Field></div><div className="flex-1"><Field label={t('tgt_node')}><Select value={e.nodeId} options={nodes.map((n) => [n.id, n.name] as const)} onChange={(nodeId) => patch(e.id, { nodeId })} /></Field></div>
      <div className="w-44"><Field label={t('c_status')}><Select value={e.action} options={(['power_off', 'power_on', 'set_channel'] as TimelineAction[]).map((a) => [a, t(`act_${a}`)] as const)} onChange={(action) => patch(e.id, { action, value: action === 'set_channel' ? e.value ?? 76 : undefined })} /></Field></div>{e.action === 'set_channel' && <div className="w-20"><Field label={t('channel')}><NumberInput value={e.value ?? 76} min={0} max={125} onChange={(v) => { if (Number.isInteger(v) && v >= 0 && v <= 125) patch(e.id, { value: v }); }} /></Field></div>}
      <IconButton label={t('delete')} onClick={() => edit((l) => l.filter((x) => x.id !== e.id))}><Trash2 size={15} /></IconButton></div>)}
    <Button disabled={!radios.length} onClick={() => edit((l) => [...l, { id: uid(), atMs: 5000, nodeId: radios[0].id, action: 'power_off' }])}><Plus size={14} />{t('addEvent')}</Button></div>;
}
