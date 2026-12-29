import type { Environment, Network } from '../../types/network';
import { ENV_PRESETS } from '../../nodes/catalog';
import { useProject } from '../../store/project';
import { useT } from '../../i18n';
import { Field, NumberInput, Select, TextInput, Toggle } from '../common/ui';

export function EnvironmentForm() {
  const t = useT(), env = useProject((s) => s.network.environment);
  const set = (patch: Partial<Environment>, key = Object.keys(patch).join()) => useProject.getState().edit((n: Network) => ({ ...n, environment: { ...n.environment, ...patch } }), `env:${key}`);
  const num = (key: 'pathLossExponent' | 'shadowingSigmaDb' | 'fadingSigmaDb' | 'noiseRiseDb' | 'forcedLossPct' | 'metersPerPixel' | 'seed', label: string, min: number, max: number, step: number, custom = false) => (
    <Field label={t(label)} tip={t(`tip_${label}`)}><NumberInput value={env[key]} min={min} max={max} step={step} onChange={(v) => { if (v >= min && v <= max && (key !== 'seed' || Number.isInteger(v))) set({ [key]: v, ...(custom ? { preset: 'custom' } : {}) }, key); }} /></Field>
  );
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field wide label={t('preset')} tip={t('tip_preset')}><Select value={env.preset} options={(['free-space', 'outdoor', 'office', 'indoor', 'custom'] as const).map((p) => [p, t(`env_${p}`)] as const)} onChange={(preset) => set({ preset, ...(preset === 'custom' ? {} : ENV_PRESETS[preset]) })} /></Field>
      {num('pathLossExponent', 'pathLoss', 1, 8, 0.1, true)}{num('shadowingSigmaDb', 'shadowing', 0, 20, 0.5, true)}
      {num('fadingSigmaDb', 'fading', 0, 20, 0.5)}{num('noiseRiseDb', 'noiseRise', 0, 60, 1)}
      {num('forcedLossPct', 'forcedLoss', 0, 100, 1)}{num('seed', 'seed', 0, 2 ** 31, 1)}
      <div className="col-span-2">{num('metersPerPixel', 'scale', 0.0001, 100, 0.01)}</div>
      <Field wide label={t('broadcastAddress')} tip={t('tip_broadcastAddress')}><TextInput ltr maxLength={10} value={env.broadcastAddress} invalid={!/^[0-9a-f]{10}$/i.test(env.broadcastAddress)} onChange={(v) => { if (/^[0-9a-f]*$/i.test(v)) set({ broadcastAddress: v.toUpperCase() }); }} /></Field>
      <div className="col-span-2"><Toggle label={t('wifi')} tip={t('tip_wifi')} value={env.wifi.enabled} onChange={(enabled) => set({ wifi: { ...env.wifi, enabled } })} /></div>
      {env.wifi.enabled && <>
        <Field label={t('wifiChannel')} tip={t('tip_wifiChannel')}><NumberInput value={env.wifi.wifiChannel} min={1} max={13} onChange={(v) => { if (Number.isInteger(v) && v >= 1 && v <= 13) set({ wifi: { ...env.wifi, wifiChannel: v } }); }} /></Field>
        <Field label={`${t('wifiDuty')} (%)`} tip={t('tip_wifiDuty')}><NumberInput value={Math.round(env.wifi.duty * 100)} min={0} max={100} onChange={(v) => { if (v >= 0 && v <= 100) set({ wifi: { ...env.wifi, duty: v / 100 } }); }} /></Field>
        <Field wide label={`${t('wifiPower')} (dBm)`} tip={t('tip_wifiPower')}><NumberInput value={env.wifi.powerDbm} min={-120} max={0} onChange={(v) => { if (v >= -120 && v <= 0) set({ wifi: { ...env.wifi, powerDbm: v } }); }} /></Field>
      </>}
    </div>
  );
}
