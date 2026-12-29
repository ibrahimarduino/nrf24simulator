import { DatabaseSync } from 'node:sqlite';
import type { ProjectFile } from '../src/types/network';
import type { PacketRecord } from '../src/types/simulation';
import type { NrfApi, ProjectKind, ProjectSummary, ReportSummary, RunSummary, VersionSummary } from '../src/types/ipc';
import type { TestReport } from '../src/types/testbench';
import { parseProject } from '../src/services/projectSchema';

/** Ordered; user_version records how many have run. Append only. */
const MIGRATIONS = [`
  CREATE TABLE projects (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL, node_count INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE project_versions (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, data TEXT NOT NULL, node_count INTEGER NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX idx_versions ON project_versions(project_id);
  CREATE TABLE runs (id INTEGER PRIMARY KEY, project_name TEXT NOT NULL, created_at TEXT NOT NULL, duration_us REAL NOT NULL, totals TEXT NOT NULL, packet_count INTEGER NOT NULL);
  CREATE TABLE run_packets (run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE, packet_id INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (run_id, packet_id)) WITHOUT ROWID;
  CREATE TABLE reports (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`];
const MAX_VERSIONS = 30;
type SaveRun = Parameters<NrfApi['runs']['save']>[0];

/** Local storage for projects, versions, runs, reports and settings. */
export class AppDatabase {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const { user_version: v } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (v > MIGRATIONS.length) throw new Error('This database was created by a newer version of the application');
    for (let i = v; i < MIGRATIONS.length; i++) this.transaction(() => { this.db.exec(MIGRATIONS[i]); this.db.exec(`PRAGMA user_version = ${i + 1}`); });
  }
  close() { this.db.close(); }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN');
    try { const r = run(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  private read(row: unknown): ProjectFile | null {
    if (!row) return null;
    const r = parseProject(JSON.parse((row as { data: string }).data));
    if (!r.ok) throw new Error(`Stored project is damaged: ${r.error}`);
    return r.project;
  }

  listProjects(kind: ProjectKind) {
    return this.db.prepare('SELECT id, name, kind, created_at AS createdAt, updated_at AS updatedAt, node_count AS nodeCount FROM projects WHERE kind = ? ORDER BY updated_at DESC, id DESC').all(kind) as unknown as ProjectSummary[];
  }
  getProject(id: number) { return this.read(this.db.prepare('SELECT data FROM projects WHERE id = ?').get(id)); }
  saveProject({ id, kind, project }: { id: number | null; kind: ProjectKind; project: ProjectFile }): number {
    const now = new Date().toISOString(), data = JSON.stringify(project), count = project.network.nodes.length;
    return this.transaction(() => {
      const old = id === null ? undefined : (this.db.prepare('SELECT data, node_count, updated_at FROM projects WHERE id = ?').get(id) as { data: string; node_count: number; updated_at: string } | undefined);
      if (!old || id === null) return Number(this.db.prepare('INSERT INTO projects (kind, name, data, node_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(kind, project.name, data, count, now, now).lastInsertRowid);
      if (old.data !== data) {
        this.db.prepare('INSERT INTO project_versions (project_id, data, node_count, created_at) VALUES (?, ?, ?, ?)').run(id, old.data, old.node_count, old.updated_at);
        this.db.prepare('DELETE FROM project_versions WHERE project_id = ? AND id NOT IN (SELECT id FROM project_versions WHERE project_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, MAX_VERSIONS);
        this.db.prepare('UPDATE projects SET name = ?, data = ?, node_count = ?, updated_at = ? WHERE id = ?').run(project.name, data, count, now, id);
      }
      return id;
    });
  }
  deleteProject(id: number) { this.db.prepare('DELETE FROM projects WHERE id = ?').run(id); }
  listVersions(id: number) { return this.db.prepare('SELECT id, project_id AS projectId, created_at AS createdAt, node_count AS nodeCount FROM project_versions WHERE project_id = ? ORDER BY id DESC').all(id) as unknown as VersionSummary[]; }
  getVersion(id: number) { return this.read(this.db.prepare('SELECT data FROM project_versions WHERE id = ?').get(id)); }

  saveRun(r: SaveRun): number {
    return this.transaction(() => {
      const id = Number(this.db.prepare('INSERT INTO runs (project_name, created_at, duration_us, totals, packet_count) VALUES (?, ?, ?, ?, ?)').run(r.projectName, new Date().toISOString(), r.durationUs, JSON.stringify(r.totals), r.packets.length).lastInsertRowid);
      const ins = this.db.prepare('INSERT INTO run_packets (run_id, packet_id, status, data) VALUES (?, ?, ?, ?)');
      for (const p of r.packets) ins.run(id, p.id, p.status, JSON.stringify(p));
      return id;
    });
  }
  listRuns(): RunSummary[] {
    return (this.db.prepare('SELECT id, project_name AS projectName, created_at AS createdAt, duration_us AS durationUs, totals, packet_count AS packetCount FROM runs ORDER BY id DESC LIMIT 200').all() as unknown as (Omit<RunSummary, 'totals'> & { totals: string })[])
      .map((r) => ({ ...r, totals: JSON.parse(r.totals) as RunSummary['totals'] }));
  }
  runPackets(id: number) { return (this.db.prepare('SELECT data FROM run_packets WHERE run_id = ? ORDER BY packet_id').all(id) as { data: string }[]).map((r) => JSON.parse(r.data) as PacketRecord); }
  deleteRun(id: number) { this.db.prepare('DELETE FROM runs WHERE id = ?').run(id); }

  saveReport(r: TestReport) { return Number(this.db.prepare('INSERT INTO reports (created_at, data) VALUES (?, ?)').run(r.createdAt, JSON.stringify(r)).lastInsertRowid); }
  listReports(): ReportSummary[] { return (this.db.prepare('SELECT id, created_at, data FROM reports ORDER BY id DESC LIMIT 200').all() as { id: number; created_at: string; data: string }[]).map((r) => ({ id: r.id, createdAt: r.created_at, report: JSON.parse(r.data) as TestReport })); }
  deleteReport(id: number) { this.db.prepare('DELETE FROM reports WHERE id = ?').run(id); }

  getSetting(key: string) { return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null; }
  setSetting(key: string, value: string) { this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value); }
}
