import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../../database/Database';
import { SCENARIOS, buildDemoProject } from '../../scenarios';
import { parseProject, parseProjectText, toProjectFile } from '../../src/services/projectSchema';
import { SimulationController } from '../../src/workers/SimulationController';
import type { SimSnapshot } from '../../src/types/simulation';

const file = () => toProjectFile('demo', buildDemoProject());
const json = (edit: (p: any) => void) => { const p = JSON.parse(JSON.stringify(file())); edit(p); return parseProject(p); };

describe('project files', () => {
  it('round-trips every scenario', () => {
    for (const s of SCENARIOS) { const p = toProjectFile(s.id, s.build()); expect(parseProjectText(JSON.stringify(p))).toEqual({ ok: true, project: JSON.parse(JSON.stringify(p)) }); }
    expect(parseProject(file()).ok).toBe(true);
  });
  it.each<[string, (p: any) => void]>([
    ['foreign format', (p) => { p.format = 'x'; }], ['newer version', (p) => { p.version = 2; }], ['bad channel', (p) => { p.network.nodes[1].radio.channel = 500; }],
    ['duplicate node id', (p) => { p.network.nodes[1].id = p.network.nodes[0].id; }], ['dangling edge', (p) => { p.network.edges[0].target = 'nope'; }],
    ['illegal wiring', (p) => { p.network.edges[0].kind = 'rf'; }], ['missing pipes', (p) => { p.network.nodes[1].radio.pipes.pop(); }],
    ['missing radio', (p) => { delete p.network.nodes[1].radio; }], ['NaN position', (p) => { p.network.nodes[0].x = null; }], ['not a list', (p) => { p.network.nodes = {}; }],
  ])('refuses %s', (_n, edit) => { expect(json(edit).ok).toBe(false); });
  it('drops unknown keys and refuses text that is not JSON', () => {
    const r = json((p) => { p.evil = 1; p.network.nodes[0].evil = 1; });
    expect(JSON.stringify(r)).not.toContain('evil'); expect(parseProjectText('{').ok).toBe(false); expect(parseProject(null).ok).toBe(false);
  });
});

describe('database', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'nrf24-test-'));
  let db: AppDatabase;
  const open = () => (db = new AppDatabase(path.join(dir, 'a.db')));
  afterEach(() => db.close());
  it('stores projects, keeps versions and survives reopening', () => {
    open();
    const id = db.saveProject({ id: null, kind: 'project', project: file() });
    const changed = file(); changed.name = 'renamed'; changed.network.nodes.pop();
    expect(db.saveProject({ id, kind: 'project', project: changed })).toBe(id);
    db.saveProject({ id, kind: 'project', project: changed }); // unchanged: no new version
    db.setSetting('last', String(id)); db.close(); open();
    expect(db.getProject(id)!.name).toBe('renamed'); expect(db.getSetting('last')).toBe(String(id));
    const versions = db.listVersions(id);
    expect(versions).toHaveLength(1); expect(db.getVersion(versions[0].id)).toEqual(JSON.parse(JSON.stringify(file())));
    expect(db.listProjects('template')).toEqual([]);
    db.deleteProject(id); expect(db.listVersions(id)).toEqual([]);
  });
  it('stores runs with their packets', () => {
    open();
    const posts: SimSnapshot[] = [];
    let t = 0;
    const c = new SimulationController(undefined, (m) => { if (m.type === 'snapshot') posts.push(m.snapshot); }, () => t);
    c.handle({ type: 'load', network: SCENARIOS[1].build() }); c.handle({ type: 'start' }); c.handle({ type: 'speed', value: 10 });
    for (let i = 0; i < 60; i++) { t += 16; c.tick(); }
    c.handle({ type: 'pause' });
    const last = posts.at(-1)!, packets = [...new Map(posts.flatMap((p) => p.packets).map((p) => [p.id, p])).values()];
    expect(last.timeUs).toBeCloseTo(9.6e6, -1); expect(last.status).toBe('paused');
    expect(packets.filter((p) => p.completedUs !== null)).toHaveLength(last.totals.completed);
    const id = db.saveRun({ projectName: 'x', durationUs: last.timeUs, totals: last.totals, packets });
    expect(db.runPackets(id)).toEqual(packets); expect(db.listRuns()[0].totals).toEqual(last.totals);
    c.handle({ type: 'step', unit: 'packet' }); expect(posts.at(-1)!.totals.completed).toBe(last.totals.completed + 1);
    c.handle({ type: 'reset' }); expect(posts.at(-1)!.timeUs).toBe(0); expect(posts.at(-1)!.totals.completed).toBe(0);
    c.dispose();
  });
  it('is cleaned up', () => { open(); db.close(); rmSync(dir, { recursive: true, force: true }); db = { close() {} } as AppDatabase; });
});
