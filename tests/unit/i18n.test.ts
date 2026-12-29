import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DICT } from '../../src/i18n/dictionary';

const files = ['src', 'scenarios'].flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(`${d}/${f}`, 'utf8')));
const all = files.join('\n');
it('has a text for every literal key, failure reason and validation code', () => {
  const used = [...all.matchAll(/\bt(?:Now)?\('([\w-]+)'/g), ...all.matchAll(/'([VW]_[A-Z0-9_]+)'/g), ...all.matchAll(/error: '(EDGE_[A-Z_]+)'/g)].map((m) => m[1]);
  const types = readFileSync('src/types/simulation.ts', 'utf8');
  used.push(...[...types.slice(types.indexOf('FailureReason ='), types.indexOf('PacketStatus =')).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]));
  expect(used.length).toBeGreaterThan(200);
  expect([...new Set(used)].filter((k) => !(k in DICT))).toEqual([]);
});
it('uses the same parameters in both languages', () => {
  const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  expect(Object.entries(DICT).filter(([, [ar, en]]) => !ar || !en || params(ar) !== params(en)).map(([k]) => k)).toEqual([]);
});
