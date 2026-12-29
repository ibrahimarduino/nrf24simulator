import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ReportSummary } from '../../types/ipc';
import type { BenchCommand, BenchMessage, TestKind, TestReport, Variant } from '../../types/testbench';
import { formatCell, reportToCsv, reportToHtml } from '../../services/export';
import { api, exportText, guarded } from '../../services/projects';
import { useProject } from '../../store/project';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { Button, Field, IconButton, Ltr, Modal, NumberInput, Select } from '../common/ui';

const KINDS: TestKind[] = ['success-rate', 'response-time', 'max-rate', 'packet-loss', 'concurrent', 'outage', 'settings-mismatch', 'compare'];
const DEFAULT_LIMIT: Record<TestKind, number> = { 'success-rate': 95, 'response-time': 10, 'max-rate': 95, 'packet-loss': 5, concurrent: 95, outage: 95, 'settings-mismatch': 95, compare: 95 };
const VARIANTS: Variant[] = [{ name: '250 Kbps', radio: { dataRate: '250K' } }, { name: '1 Mbps', radio: { dataRate: '1M' } }, { name: '2 Mbps', radio: { dataRate: '2M' } }];

export function TestBenchDialog() {
  const t = useT(), network = useProject((s) => s.network), name = useProject((s) => s.name), radios = network.nodes.filter((n) => n.radio);
  const [kind, setKind] = useState<TestKind>('success-rate'), [durationS, setDuration] = useState(10), [repeats, setRepeats] = useState(3), [threshold, setThreshold] = useState(95);
  const [nodeId, setNodeId] = useState((radios.find((n) => n.radio!.mode !== 'TX') ?? radios[0])?.id ?? ''), [variants, setVariants] = useState(VARIANTS);
  const [progress, setProgress] = useState<number | null>(null), [report, setReport] = useState<TestReport | null>(null), [history, setHistory] = useState<ReportSummary[]>([]);
  const worker = useRef<Worker | null>(null);
  const loadHistory = () => void guarded(() => api().reports.list()).then((r) => r && setHistory(r));
  const cancel = () => { worker.current?.terminate(); worker.current = null; setProgress(null); };
  useEffect(() => { loadHistory(); return () => worker.current?.terminate(); }, []);

  const run = () => {
    cancel(); setReport(null); setProgress(0);
    const w = (worker.current = new Worker(new URL('../../workers/testbench.worker.ts', import.meta.url), { type: 'module' }));
    const failed = (error: string) => { useUi.getState().toast('error', t('opFailed', { error })); cancel(); };
    w.onerror = (e) => failed(e.message);
    w.onmessage = ({ data: m }: MessageEvent<BenchMessage>) => {
      if (m.type === 'progress') setProgress(m.value);
      else if (m.type === 'error') failed(m.message);
      else { setReport(m.report); cancel(); void guarded(() => api().reports.save(m.report)).then(loadHistory); }
    };
    w.postMessage({ network, projectName: name, params: { kind, durationS, repeats, threshold, nodeId, variants } } satisfies BenchCommand);
  };
  const usesRepeats = kind === 'success-rate' || kind === 'response-time' || kind === 'packet-loss' || kind === 'compare';
  const setVariant = (i: number, v: Partial<Variant>) => setVariants(variants.map((x, k) => (k === i ? { ...x, ...v } : x)));
  const radioField = (i: number, k: keyof Variant['radio'], v: string) => { const radio = { ...variants[i].radio }; if (v === '') delete radio[k]; else Object.assign(radio, { [k]: k === 'dataRate' ? v : Number(v) }); setVariant(i, { radio }); };
  return (
    <Modal size="lg" title={t('testBench')} onClose={() => useUi.getState().set({ dialog: null })}>
      <div className="grid grid-cols-[260px_1fr] gap-6 min-h-[420px]">
        <div className="space-y-4">
          <Field label={t('t_test')}><Select value={kind} options={KINDS.map((k) => [k, t(`t_${k}`)] as const)} onChange={(k) => { setKind(k); setThreshold(DEFAULT_LIMIT[k]); }} /></Field>
          <p className="text-muted leading-5">{t(`td_${kind}`)}</p>
          <div className="grid grid-cols-2 gap-3"><Field label={t('duration')}><NumberInput value={durationS} min={1} max={600} onChange={(v) => { if (v >= 1 && v <= 600) setDuration(v); }} /></Field>{usesRepeats && <Field label={t('repeats')}><NumberInput value={repeats} min={1} max={20} onChange={(v) => { if (Number.isInteger(v) && v >= 1 && v <= 20) setRepeats(v); }} /></Field>}</div>
          {kind !== 'settings-mismatch' && kind !== 'compare' && <Field label={t(kind === 'response-time' ? 'limitMs' : kind === 'packet-loss' ? 'limitMax' : 'limitMin')}><NumberInput value={threshold} min={0} onChange={(v) => { if (v >= 0) setThreshold(v); }} /></Field>}
          {kind === 'outage' && <Field label={t('outageNode')}><Select value={nodeId} options={radios.map((n) => [n.id, n.name] as const)} onChange={setNodeId} /></Field>}
          {progress === null ? <Button variant="primary" className="w-full" data-testid="run-test" disabled={!radios.length || (kind === 'compare' && variants.length < 2)} onClick={run}>{t('runTest')}</Button>
            : <div className="space-y-2"><div className="h-1.5 rounded bg-raised overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress * 100)}><div className="h-full bg-accent" style={{ width: `${progress * 100}%` }} /></div><Button className="w-full" onClick={cancel}>{t('cancel')}</Button></div>}
          {history.length > 0 && <section><h3 className="font-semibold mb-1">{t('savedReports')}</h3><ul className="max-h-40 overflow-auto">{history.map((h) => <li key={h.id} className="flex items-center"><button type="button" className="row-btn flex-1 min-w-0 truncate text-start px-1.5 py-1 rounded" onClick={() => setReport(h.report)}>{t(`t_${h.report.kind}`)} · {h.report.projectName}</button><IconButton label={t('delete')} onClick={() => void guarded(() => api().reports.remove(h.id)).then(loadHistory)}><Trash2 size={13} /></IconButton></li>)}</ul></section>}
        </div>
        <div className="min-w-0">
          {kind === 'compare' && <table className="table mb-5"><thead><tr>{['name', 'dataRate', 'txPower', 'arc', 'ard'].map((k) => <th key={k}>{t(k)}</th>)}<th /></tr></thead><tbody>{variants.map((v, i) => <tr key={i}>
            <td className="py-1!"><input className="input" value={v.name} maxLength={40} aria-label={t('name')} onChange={(e) => setVariant(i, { name: e.target.value })} /></td>
            <td><Select value={v.radio.dataRate ?? ''} options={[['', '–'], ['250K', '250 Kbps'], ['1M', '1 Mbps'], ['2M', '2 Mbps']] as const} onChange={(x) => radioField(i, 'dataRate', x)} /></td><td><Select value={String(v.radio.txPower ?? '')} options={[['', '–'], ...['-18', '-12', '-6', '0'].map((x) => [x, `${x} dBm`] as const)]} onChange={(x) => radioField(i, 'txPower', x)} /></td>
            <td><Select value={String(v.radio.arc ?? '')} options={[['', '–'], ...Array.from({ length: 16 }, (_, x) => [String(x), String(x)] as const)]} onChange={(x) => radioField(i, 'arc', x)} /></td><td><Select value={String(v.radio.ard ?? '')} options={[['', '–'], ...Array.from({ length: 16 }, (_, x) => [String((x + 1) * 250), `${(x + 1) * 250} µs`] as const)]} onChange={(x) => radioField(i, 'ard', x)} /></td>
            <td><IconButton label={t('delete')} onClick={() => setVariants(variants.filter((_, k) => k !== i))}><Trash2 size={14} /></IconButton></td></tr>)}</tbody></table>}
          {kind === 'compare' && variants.length < 8 && <Button className="mb-5" onClick={() => setVariants([...variants, { name: `#${variants.length + 1}`, radio: {} }])}><Plus size={14} />{t('addVariant')}</Button>}
          {report && <Report report={report} />}
        </div>
      </div>
    </Modal>
  );
}

function Report({ report: r }: { report: TestReport }) {
  const t = useT(), lang = useUi((s) => s.lang), file = `report-${r.kind}`;
  const pdf = () => guarded(async () => { const x = await api().files.savePdf({ name: file, html: reportToHtml(r, lang) }); if (x.ok) useUi.getState().toast('info', t('exported', { path: x.path })); else if (!x.canceled) useUi.getState().toast('error', t('opFailed', { error: x.error ?? '' })); });
  return (
    <section data-testid="report"><div className="flex items-start gap-2 mb-3"><div className="flex-1"><h3 className="font-semibold text-[15px]">{t(`t_${r.kind}`)}</h3>
      <p className="mt-1" data-verdict={r.verdict} style={{ color: r.verdict === 'PASS' ? 'var(--ok)' : r.verdict === 'FAIL' ? 'var(--bad)' : undefined }}>{t(`v_${r.verdict}`)}{r.headline.value !== null && <> · {t(`m_${r.headline.key}`)} <Ltr>{formatCell(r.headline.value, r.headline.format, lang)}</Ltr></>}</p>{r.verdict === 'NO_TRAFFIC' && <p className="text-muted">{t('noTrafficHint')}</p>}</div>
      <Button onClick={() => void exportText(file, 'csv', reportToCsv(r, lang))}>{t('exportCsv')}</Button><Button data-testid="export-pdf" onClick={() => void pdf()}>{t('exportPdf')}</Button></div>
      <div className="overflow-x-auto"><table className="table"><thead><tr>{r.columns.map((c) => <th key={c.key}>{t(`m_${c.key}`)}</th>)}</tr></thead><tbody>{r.rows.map((row, i) => <tr key={i}>{r.columns.map((c) => <td key={c.key}>{c.format === 'code' || c.format === 'reason' ? formatCell(row[c.key], c.format, lang) : <Ltr>{formatCell(row[c.key], c.format, lang)}</Ltr>}</td>)}</tr>)}</tbody></table></div>
      <p className="text-muted mt-3 leading-5">{t('reportMeta', { nodes: r.networkSummary.nodes, n: r.networkSummary.pathLossExponent, s: r.networkSummary.shadowingSigmaDb, seed: r.seed })}<br />{t('disclaimer')}</p></section>
  );
}
