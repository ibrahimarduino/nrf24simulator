import type { PacketRecord } from '../types/simulation';
import type { CellFormat, TestReport } from '../types/testbench';
import type { Lang } from '../store/ui';
import { translate } from '../i18n';
import { describePayload, toHex } from '../utils/bytes';

type Cell = string | number | null | undefined;
/** RFC 4180 with a BOM for Excel. Text starting like a formula is neutralised. */
export function toCsv(rows: Cell[][]): string {
  const cell = (v: Cell) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v);
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

export function packetsToCsv(packets: PacketRecord[], name: (id: string | null) => string | null): string {
  return toCsv([
    ['packet_id', 'source', 'destination', 'address', 'pipe', 'channel', 'payload_hex', 'payload_text', 'length', 'timestamp_us', 'delay_us', 'retries', 'ack_status', 'status', 'failure', 'ack_payload_hex'],
    ...packets.map((p) => [p.id, name(p.sourceId) ?? p.sourceId, p.broadcast ? 'BROADCAST' : name(p.destId) ?? '', p.address, p.pipe, p.channel, toHex(p.payload), describePayload(p.payload), p.payload.length, Math.round(p.createdUs), p.deliveredUs === null ? null : Math.round(p.deliveredUs - p.createdUs), p.retries, p.ack, p.status, p.failure, p.ackPayload ? toHex(p.ackPayload) : null]),
  ]);
}

export function formatCell(v: Cell, f: CellFormat, lang: Lang): string {
  if (v === null || v === undefined) return '–';
  if (f === 'reason') return translate(lang, String(v));
  if (f === 'code') return translate(lang, `x_${v}`);
  if (typeof v === 'string') return v;
  const n = (d: number) => v.toLocaleString('en-US', { maximumFractionDigits: d });
  return f === 'pct' ? `${n(1)}%` : f === 'ms' ? `${n(3)} ms` : f === 'int' ? n(0) : n(2);
}
export function reportToCsv(r: TestReport, lang: Lang): string {
  const t = (k: string) => translate(lang, k);
  return toCsv([
    [t(`t_${r.kind}`), r.projectName, r.createdAt], [t('result'), t(`v_${r.verdict}`), formatCell(r.headline.value, r.headline.format, lang)], [t('disclaimer')], [],
    r.columns.map((c) => t(`m_${c.key}`)),
    ...r.rows.map((row) => r.columns.map((c) => { const v = row[c.key]; return typeof v === 'number' ? Number(v.toFixed(4)) : formatCell(v, c.format, lang); })),
  ]);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function reportToHtml(r: TestReport, lang: Lang): string {
  const t = (k: string, p?: Record<string, string | number>) => esc(translate(lang, k, p));
  const color = { PASS: '#008a17', FAIL: '#c22f30', INFO: '#257de0', NO_TRAFFIC: '#666' }[r.verdict];
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><meta charset="utf-8"><title>${t(`t_${r.kind}`)}</title>
<style>body{font:13px/1.6 "Segoe UI",Tahoma,"Noto Sans Arabic",sans-serif;color:#191919;margin:24px}h1{font-size:22px;margin:0}p{margin:4px 0}.muted{color:#666}.verdict{margin:18px 0;font-size:18px;font-weight:600;color:${color}}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:start}th{border-bottom:2px solid #191919}td{font-variant-numeric:tabular-nums}tr{break-inside:avoid}footer{margin-top:20px;border-top:1px solid #ddd;padding-top:8px}</style>
<h1>${t(`t_${r.kind}`)}</h1><p>${esc(r.projectName)} · <bdi>${esc(new Date(r.createdAt).toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB'))}</bdi></p>
<p class="muted">${t(`td_${r.kind}`)}</p><p class="muted">${t('reportMeta', { nodes: r.networkSummary.nodes, n: r.networkSummary.pathLossExponent, s: r.networkSummary.shadowingSigmaDb, seed: r.seed })} · ${t('duration')}: ${r.params.durationS}</p>
<p class="verdict">${t(`v_${r.verdict}`)} · ${t(`m_${r.headline.key}`)} <bdi>${esc(formatCell(r.headline.value, r.headline.format, lang))}</bdi></p>
<table><thead><tr>${r.columns.map((c) => `<th>${t(`m_${c.key}`)}</th>`).join('')}</tr></thead><tbody>${r.rows.map((row) => `<tr>${r.columns.map((c) => `<td><bdi>${esc(formatCell(row[c.key], c.format, lang))}</bdi></td>`).join('')}</tr>`).join('')}</tbody></table>
<footer class="muted">${t('disclaimer')}</footer></html>`;
}
