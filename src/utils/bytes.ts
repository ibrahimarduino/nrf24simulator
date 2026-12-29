const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export const textToBytes = (s: string): number[] => Array.from(enc.encode(s));
export const toHex = (b: readonly number[], sep = ' ') => b.map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(sep);
export const toAscii = (b: readonly number[]) => b.map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');

/** Strips trailing zero padding, which static payloads add. */
export function trimPadding(b: readonly number[]): number[] {
  let n = b.length;
  while (n > 0 && b[n - 1] === 0) n--;
  return b.slice(0, n);
}

export function bytesToText(b: readonly number[]): string | null {
  try {
    const s = dec.decode(new Uint8Array(trimPadding(b)));
    // eslint-disable-next-line no-control-regex
    return /[\x00-\x08\x0e-\x1f]/.test(s) ? null : s;
  } catch { return null; }
}

export function tryJson(b: readonly number[]): unknown {
  const s = bytesToText(b);
  if (!s) return undefined;
  try { return JSON.parse(s); } catch { return undefined; }
}

/** Parses "DE AD BE EF" / "0xDEADBEEF". Returns null if malformed. */
export function parseHex(s: string): number[] | null {
  const c = s.replace(/0x/gi, '').replace(/[\s:,]/g, '');
  if (c.length % 2 || !/^[0-9a-f]*$/i.test(c)) return null;
  return (c.match(/../g) ?? []).map((x) => parseInt(x, 16));
}

/** Human-readable payload: text when printable, otherwise hex. */
export const describePayload = (b: readonly number[]) => bytesToText(b) || toHex(b);
