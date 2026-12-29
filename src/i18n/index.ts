import { useUi, type Lang } from '../store/ui';
import { DICT, type Key } from './dictionary';

/** Keeps Latin names, paths and units readable inside Arabic text. */
const isolate = (lang: Lang, v: string | number) => (lang === 'ar' && typeof v === 'string' ? `\u2068${v}\u2069` : String(v));
/** Marks a technical label such as "0 dBm" as left-to-right. */
export const ltr = (s: string) => (/[\u0600-\u06ff]/.test(s) ? s : `\u2066${s}\u2069`);

type Params = Record<string, string | number>;
export function translate(lang: Lang, key: string, params?: Params): string {
  const entry = (DICT as Record<string, [string, string]>)[key];
  if (!entry) return key;
  const s = entry[lang === 'ar' ? 0 : 1];
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? isolate(lang, params[k]) : m)) : s;
}
/** Translator bound to the current language. Accepts dynamic keys such as failure codes. */
export function useT() {
  const lang = useUi((s) => s.lang);
  return (key: Key | (string & {}), params?: Params) => translate(lang, key, params);
}
export const tNow = (key: Key | (string & {}), params?: Params) => translate(useUi.getState().lang, key, params);
