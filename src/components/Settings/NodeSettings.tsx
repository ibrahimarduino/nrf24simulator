import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { GeneratorConfig, GeneratorField, HardwareConfig, NetNode, RadioConfig } from '../../types/network';
import { catalogEntry } from '../../nodes/catalog';
import { MAX_PAYLOAD, currentMa, pipeAddress, supportsRate } from '../../simulation/RadioModel';
import { DataGenerator, sampleSize } from '../../simulation/DataGenerator';
import { validateNode } from '../../simulation/Validation';
import { Random } from '../../utils/random';
import { bytesToText, toHex } from '../../utils/bytes';
import { managerFor, useProject } from '../../store/project';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { Button, Field, IconButton, Ltr, Modal, NumberInput, Select, Tabs, TextInput, Toggle } from '../common/ui';
import { CodeEditor } from './CodeEditor';

type Tab = 'general' | 'radio' | 'pipes' | 'hardware' | 'generator' | 'script';
const hexOnly = (v: string) => /^[0-9a-f]*$/i.test(v);

export function NodeSettings({ id }: { id: string }) {
  const t = useT(), set = useUi((s) => s.set);
  const network = useProject((s) => s.network), original = network.nodes.find((n) => n.id === id);
  const [draft, setDraft] = useState<NetNode>(() => structuredClone(original!));
  const [tab, setTab] = useState<Tab>(draft.radio ? 'radio' : draft.generator ? 'generator' : draft.script ? 'script' : 'general');
  const issues = useMemo(() => validateNode(draft), [draft]);
  const close = () => set({ dialog: null });
  if (!original) return null;
  const patch = (p: Partial<NetNode>) => setDraft((d) => ({ ...d, ...p }));
  const tabs: [Tab, string][] = [];
  if (draft.radio) tabs.push(['radio', t('tab_radio')], ['pipes', t('tab_pipes')], ['hardware', t('tab_hardware')]); else tabs.push(['general', t('tab_general')]);
  if (draft.generator) tabs.push(['generator', t('tab_generator')]);
  if (catalogEntry(draft.kind).canRunCode) tabs.push(['script', t('tab_script')]);
  const board = draft.radio ? managerFor(network).boardOf(id) : undefined;
  const identity = <><Field label={t('name')} tip={t('tip_name')}><TextInput value={draft.name} maxLength={40} invalid={!draft.name.trim()} onChange={(name) => patch({ name })} /></Field><Field label={t('nodeId')} tip={t('tip_nodeId')}><NumberInput value={draft.nodeId} min={1} max={65535} onChange={(nodeId) => patch({ nodeId })} /></Field></>;
  return (
    <Modal size={tab === 'script' ? 'lg' : 'md'} title={`${t('openSettings')}: ${original.name}`} onClose={close} footer={<>
      <div className="flex-1 min-w-0 max-h-16 overflow-auto space-y-0.5" role="status">{issues.map((i, k) => <p key={k} className={i.severity === 'error' ? 'text-bad' : 'text-warn'}>{t(i.code, i.params)}</p>)}</div>
      <Button onClick={close}>{t('cancel')}</Button><Button variant="primary" data-testid="apply" disabled={issues.some((i) => i.severity === 'error')} onClick={() => { useProject.getState().updateNode(id, { ...draft, x: original.x, y: original.y, powered: original.powered, groupId: original.groupId }); close(); }}>{t('apply')}</Button></>}>
      <Tabs value={tab} tabs={tabs} onChange={setTab} />
      {tab === 'general' && <div className="grid grid-cols-2 gap-4">{identity}{draft.analyzer && <><Toggle label={t('allChannels')} tip={t('tip_allChannels')} value={draft.analyzer.allChannels} onChange={(allChannels) => patch({ analyzer: { ...draft.analyzer!, allChannels } })} />{!draft.analyzer.allChannels && <Field label={t('channel')} tip={t('tip_channel')}><NumberInput value={draft.analyzer.channel} min={0} max={125} onChange={(v) => { if (Number.isInteger(v) && v >= 0 && v <= 125) patch({ analyzer: { ...draft.analyzer!, channel: v } }); }} /></Field>}</>}</div>}
      {tab === 'radio' && <RadioTab node={draft} identity={identity} onChange={(radio) => patch({ radio })} />}
      {tab === 'pipes' && <PipesTab radio={draft.radio!} onChange={(radio) => patch({ radio })} />}
      {tab === 'hardware' && <HardwareTab node={draft} onChange={(hardware) => patch({ hardware })} />}
      {tab === 'generator' && <GeneratorTab node={draft} onChange={(generator) => patch({ generator })} />}
      {tab === 'script' && <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-6"><Toggle label={t('scriptEnabled')} tip={t('tip_scriptEnabled')} value={draft.script!.enabled} onChange={(enabled) => patch({ script: { ...draft.script!, enabled } })} /><div className="w-60"><Field label={t('loopInterval')} tip={t('tip_loopInterval')}><NumberInput value={draft.script!.loopIntervalMs} min={1} max={3600000} onChange={(v) => { if (v >= 1 && v <= 3600000) patch({ script: { ...draft.script!, loopIntervalMs: v } }); }} /></Field></div></div>
        {board && <p className="text-warn">{t('scriptOnBoard', { name: board.name })}</p>}
        <CodeEditor value={draft.script!.source} onChange={(source) => setDraft((d) => ({ ...d, script: { ...d.script!, source } }))} /><p className="text-muted">{t('scriptNote')}</p></div>}
    </Modal>
  );
}

function RadioTab({ node, identity, onChange }: { node: NetNode; identity: React.ReactNode; onChange: (r: RadioConfig) => void }) {
  const t = useT(), r = node.radio!, set = (p: Partial<RadioConfig>) => onChange({ ...r, ...p });
  const F = (key: string, el: React.ReactNode, unit = '') => <Field label={`${t(key)}${unit}`} tip={t(`tip_${key}`)}>{el}</Field>;
  const rates = (['250K', '1M', '2M'] as const).filter((x) => supportsRate(node.hardware!.moduleType, x) || x === r.dataRate);
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">{identity}
      {F('mode', <Select value={r.mode} options={(['TX', 'RX', 'TRX'] as const).map((m) => [m, t(`mode_${m}`)] as const)} onChange={(mode) => set({ mode })} />)}
      {F('channel', <NumberInput value={r.channel} min={0} max={125} onChange={(channel) => set({ channel })} />, ` (\u2066${2400 + r.channel} MHz\u2069)`)}
      {F('dataRate', <Select value={r.dataRate} options={rates.map((x) => [x, { '250K': '250 Kbps', '1M': '1 Mbps', '2M': '2 Mbps' }[x]] as const)} onChange={(dataRate) => set({ dataRate })} />)}
      {F('txPower', <Select value={r.txPower} options={([-18, -12, -6, 0] as const).map((x) => [x, `${x} dBm`] as const)} onChange={(txPower) => set({ txPower })} />)}
      {F('crc', <Select value={r.crc} options={[[0, t('disabled')], [8, '8-bit'], [16, '16-bit']] as const} onChange={(crc) => set({ crc })} />)}
      {F('addressWidth', <Select value={r.addressWidth} options={([3, 4, 5] as const).map((x) => [x, t('bytes', { n: x })] as const)} onChange={(addressWidth) => set({ addressWidth })} />)}
      {F('payloadSize', <NumberInput disabled={r.dynamicPayload} value={r.payloadSize} min={1} max={32} onChange={(payloadSize) => set({ payloadSize })} />)}
      {F('ard', <Select value={r.ard} options={Array.from({ length: 16 }, (_, i) => [(i + 1) * 250, `${(i + 1) * 250} µs`] as const)} onChange={(ard) => set({ ard })} />)}
      {F('arc', <NumberInput value={r.arc} min={0} max={15} onChange={(arc) => set({ arc })} />)}
      <div className="col-span-full flex flex-wrap gap-x-8">
        {/* The chip's features depend on each other; switching one off switches off what needs it. */}
        <Toggle label={t('autoAck')} tip={t('tip_autoAck')} value={r.autoAck} onChange={(v) => set(v ? { autoAck: true } : { autoAck: false, dynamicPayload: false, ackPayload: false })} />
        <Toggle label={t('dynamicPayload')} tip={t('tip_dynamicPayload')} value={r.dynamicPayload} onChange={(v) => set(v ? { dynamicPayload: true, autoAck: true } : { dynamicPayload: false, ackPayload: false })} />
        <Toggle label={t('ackPayload')} tip={t('tip_ackPayload')} value={r.ackPayload} onChange={(v) => set(v ? { ackPayload: true, dynamicPayload: true, autoAck: true } : { ackPayload: false })} />
      </div>
    </div>
  );
}

function PipesTab({ radio: r, onChange }: { radio: RadioConfig; onChange: (r: RadioConfig) => void }) {
  const t = useT();
  const bad = (a: string, i: number) => (i < 2 ? ![6, 8, 10].includes(a.length) || a.length < r.addressWidth * 2 : a.length !== 2);
  return (
    <div className="space-y-4">
      <div className="max-w-64"><Field label={t('txAddress')} tip={t('tip_txAddress')}><TextInput ltr maxLength={10} value={r.txAddress} invalid={bad(r.txAddress, 0)} onChange={(v) => { if (hexOnly(v)) onChange({ ...r, txAddress: v.toUpperCase() }); }} /></Field></div>
      <table className="table"><thead><tr><th>{t('c_pipe')}</th><th>{t('address')}</th><th>{t('fullAddress')}</th></tr></thead><tbody>
        {r.pipes.map((p, i) => <tr key={i}><td><Toggle label={t('pipe', { n: i })} tip={t(i < 2 ? 'tip_pipe01' : 'tip_pipe25')} value={p.enabled} onChange={(enabled) => onChange({ ...r, pipes: r.pipes.map((x, k) => (k === i ? { ...x, enabled } : x)) })} /></td>
          <td><div className="w-32"><TextInput ltr maxLength={i < 2 ? 10 : 2} value={p.address} invalid={bad(p.address, i)} onChange={(v) => { if (hexOnly(v)) onChange({ ...r, pipes: r.pipes.map((x, k) => (k === i ? { ...x, address: v.toUpperCase() } : x)) }); }} /></div></td><td className="font-mono"><Ltr>{pipeAddress(r, i)}</Ltr></td></tr>)}
      </tbody></table>
    </div>
  );
}

function HardwareTab({ node, onChange }: { node: NetNode; onChange: (h: HardwareConfig) => void }) {
  const t = useT(), h = node.hardware!, set = (p: Partial<HardwareConfig>) => onChange({ ...h, ...p }), pa = h.moduleType === 'nRF24L01+PA/LNA';
  return (
    <div className="space-y-4"><p className="text-muted">{t('hwNote')}</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <Field label={t('moduleType')} tip={t('tip_moduleType')}><Select value={h.moduleType} options={(['nRF24L01', 'nRF24L01+', 'nRF24L01+PA/LNA'] as const).map((x) => [x, x] as const)} onChange={(moduleType) => set({ moduleType })} /></Field>
        <Field label={`${t('antennaGain')} (dBi)`} tip={t('tip_antennaGain')}><NumberInput value={h.antennaGainDbi} min={-10} max={24} step={0.5} onChange={(antennaGainDbi) => set({ antennaGainDbi })} /></Field>
        <Field label={`${t('supplyVoltage')} (V)`} tip={t('tip_supplyVoltage')}><NumberInput value={h.supplyVoltage} min={1.9} max={3.6} step={0.1} onChange={(supplyVoltage) => set({ supplyVoltage })} /></Field>
        <Field label={`${t('spi')} (MHz)`} tip={t('tip_spi')}><NumberInput value={h.spiMhz} min={0.1} max={10} step={1} onChange={(spiMhz) => set({ spiMhz })} /></Field>
        <Field label={t('cePin')} tip={t('tip_pins')}><NumberInput value={h.cePin} min={0} max={48} onChange={(cePin) => set({ cePin })} /></Field>
        <Field label={t('csnPin')} tip={t('tip_pins')}><NumberInput value={h.csnPin} min={0} max={48} onChange={(csnPin) => set({ csnPin })} /></Field>
        <Field label={t('ackPayloadText')} tip={t('tip_ackPayloadText')}><TextInput value={h.ackPayloadText} maxLength={64} disabled={!node.radio!.ackPayload} onChange={(ackPayloadText) => set({ ackPayloadText })} /></Field>
      </div>
      <div className="flex flex-wrap gap-x-8"><Toggle label={t('paLna')} tip={t('tip_paLna')} value={pa} onChange={(v) => set({ moduleType: v ? 'nRF24L01+PA/LNA' : 'nRF24L01+' })} /><Toggle label={t('acceptBroadcast')} tip={t('tip_acceptBroadcast')} value={h.acceptBroadcast} onChange={(acceptBroadcast) => set({ acceptBroadcast })} /></div>
      <p>{t('consumption')}: <Ltr className="tabular-nums">TX {currentMa(node, 'tx')} mA · RX {currentMa(node, 'rx')} mA · Standby {currentMa(node, 'standby')} mA</Ltr></p>
    </div>
  );
}

function GeneratorTab({ node, onChange }: { node: NetNode; onChange: (g: GeneratorConfig) => void }) {
  const t = useT(), g = node.generator!, set = (p: Partial<GeneratorConfig>) => onChange({ ...g, ...p });
  const field = (i: number, p: Partial<GeneratorField>) => set({ fields: g.fields.map((f, k) => (k === i ? { ...f, ...p } : f)) });
  const max = node.radio && !node.radio.dynamicPayload ? node.radio.payloadSize : MAX_PAYLOAD, size = sampleSize(g);
  const preview = useMemo(() => new DataGenerator({ ...g, trigger: 'periodic' }, new Random(1)).next(0), [g]);
  const usesFields = g.format === 'json' || g.format === 'compact-json' || g.format === 'float32';
  return (
    <div className="space-y-4">
      <Toggle label={t('genEnabled')} tip={t('tip_genEnabled')} value={g.enabled} onChange={(enabled) => set({ enabled })} />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <Field label={t('trigger')} tip={t('tip_trigger')}><Select value={g.trigger} options={(['periodic', 'on-change', 'random'] as const).map((x) => [x, t(`trg_${x}`)] as const)} onChange={(trigger) => set({ trigger })} /></Field>
        <Field label={`${t('interval')} (ms)`} tip={t('tip_interval')}><NumberInput value={g.intervalMs} min={0.1} max={3600000} onChange={(intervalMs) => set({ intervalMs })} /></Field>
        {g.trigger === 'on-change' && <Field label={t('changeThreshold')} tip={t('tip_changeThreshold')}><NumberInput value={g.changeThreshold} min={0} step={0.1} onChange={(v) => { if (v >= 0) set({ changeThreshold: v }); }} /></Field>}
        <Field label={t('destination')} tip={t('tip_destination')}><Select value={g.destination} options={(['links', 'address', 'broadcast'] as const).map((x) => [x, t(`dst_${x}`)] as const)} onChange={(destination) => set({ destination })} /></Field>
        <Field label={t('format')} tip={t('tip_format')}><Select value={g.format} options={(['compact-json', 'json', 'float32', 'text', 'hex', 'random-bytes'] as const).map((x) => [x, t(`fmt_${x}`)] as const)} onChange={(format) => set({ format })} /></Field>
        {(g.format === 'text' || g.format === 'hex') && <Field label={t('literal')} tip={t('tip_literal')}><TextInput ltr={g.format === 'hex'} value={g.literal} maxLength={200} invalid={size === null} onChange={(literal) => set({ literal })} /></Field>}
        {g.format === 'random-bytes' && <Field label={t('sizeBytes')} tip={t('tip_sizeBytes')}><NumberInput value={g.sizeBytes} min={1} max={32} onChange={(v) => { if (Number.isInteger(v) && v >= 1 && v <= 32) set({ sizeBytes: v }); }} /></Field>}
      </div>
      {usesFields && <div><table className="table"><thead><tr>{['fieldKey', 'fieldKind', 'fieldBase', 'fieldSpread', 'fieldPeriod', 'fieldDecimals'].map((k) => <th key={k}>{t(k)}</th>)}<th /></tr></thead><tbody>
        {g.fields.map((f, i) => <tr key={i}><td className="py-1!"><TextInput ltr value={f.key} maxLength={32} onChange={(key) => field(i, { key })} /></td><td><Select value={f.kind} options={(['sensor', 'constant', 'random', 'sine', 'counter', 'boolean'] as const).map((x) => [x, t(`fk_${x}`)] as const)} onChange={(kind) => field(i, { kind })} /></td>
          <td><NumberInput value={f.base} disabled={f.kind === 'boolean'} onChange={(base) => field(i, { base })} /></td><td><NumberInput value={f.spread} disabled={f.kind === 'boolean' || f.kind === 'constant'} onChange={(spread) => field(i, { spread })} /></td>
          <td><NumberInput value={f.periodS} min={0.001} disabled={f.kind !== 'sine'} onChange={(v) => { if (v > 0) field(i, { periodS: v }); }} /></td><td><NumberInput value={f.decimals} min={0} max={6} onChange={(v) => { if (Number.isInteger(v) && v >= 0 && v <= 6) field(i, { decimals: v }); }} /></td>
          <td><IconButton label={t('delete')} onClick={() => set({ fields: g.fields.filter((_, k) => k !== i) })}><Trash2 size={14} /></IconButton></td></tr>)}
      </tbody></table>
        {g.fields.length < 16 && <Button className="mt-2" onClick={() => set({ fields: [...g.fields, { key: `value${g.fields.length + 1}`, kind: 'random', base: 50, spread: 10, periodS: 60, decimals: 1 }] })}><Plus size={14} />{t('addField')}</Button>}</div>}
      <div><span className={size !== null && size > max ? 'text-bad' : 'text-muted'}>{t('sampleSize', { n: size ?? '–', max })}</span>{preview && <p className="font-mono mt-1 break-all select-text" dir="ltr">{g.format === 'float32' || g.format === 'random-bytes' || g.format === 'hex' ? toHex(preview) : bytesToText(preview) ?? toHex(preview)}</p>}</div>
    </div>
  );
}
