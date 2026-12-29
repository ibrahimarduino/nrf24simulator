import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { readFile, stat, writeFile } from 'node:fs/promises';
import type { AppDatabase } from '../../database/Database';
import type { FileResult, NrfApi, ProjectKind } from '../../src/types/ipc';
import { parseProject, parseProjectText } from '../../src/services/projectSchema';
import { renderPdf } from './pdf';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const id = (v: unknown): number => { if (!Number.isSafeInteger(v) || (v as number) < 1) throw new Error('Invalid id'); return v as number; };
const text = (v: unknown, max: number): string => { if (typeof v !== 'string' || v.length > max) throw new Error('Invalid text argument'); return v; };
const kind = (v: unknown): ProjectKind => { if (v !== 'project' && v !== 'template' && v !== 'scenario') throw new Error('Invalid project kind'); return v; };
const project = (v: unknown) => { const r = parseProject(v); if (!r.ok) throw new Error(r.error); return r.project; };
const fileName = (v: unknown, ext: string) => `${text(v, 200).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'export'}.${ext}`;

/** Registers every channel. Arguments are checked here because the renderer is not trusted. */
export function registerIpc(db: AppDatabase, isTrusted: (e: IpcMainInvokeEvent) => boolean) {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args: unknown[]) => { if (!isTrusted(e)) throw new Error('Untrusted sender'); return fn(e, ...args); });

  handle('projects:list', (_e, k) => db.listProjects(kind(k)));
  handle('projects:get', (_e, i) => db.getProject(id(i)));
  handle('projects:save', (_e, r) => {
    const q = r as Parameters<NrfApi['projects']['save']>[0];
    return db.saveProject({ id: q.id === null ? null : id(q.id), kind: kind(q.kind), project: project(q.project) });
  });
  handle('projects:remove', (_e, i) => db.deleteProject(id(i)));
  handle('projects:versions', (_e, i) => db.listVersions(id(i)));
  handle('projects:getVersion', (_e, i) => db.getVersion(id(i)));

  handle('runs:save', (_e, r) => {
    const q = r as Parameters<NrfApi['runs']['save']>[0];
    if (!Array.isArray(q.packets) || q.packets.length > 10_000 || !Number.isFinite(q.durationUs) || typeof q.totals !== 'object') throw new Error('Invalid run');
    return db.saveRun({ projectName: text(q.projectName, 200), durationUs: q.durationUs, totals: q.totals, packets: q.packets });
  });
  handle('runs:list', () => db.listRuns());
  handle('runs:packets', (_e, i) => db.runPackets(id(i)));
  handle('runs:remove', (_e, i) => db.deleteRun(id(i)));

  handle('reports:save', (_e, r) => { if (typeof r !== 'object' || r === null) throw new Error('Invalid report'); return db.saveReport(r as Parameters<NrfApi['reports']['save']>[0]); });
  handle('reports:list', () => db.listReports());
  handle('reports:remove', (_e, i) => db.deleteReport(id(i)));

  handle('settings:get', (_e, k) => db.getSetting(text(k, 100)));
  handle('settings:set', (_e, k, v) => db.setSetting(text(k, 100), text(v, 100_000)));

  const save = async (e: IpcMainInvokeEvent, name: string, ext: string, content: () => Promise<string | Uint8Array>): Promise<FileResult> => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { await writeFile(r.filePath, await content()); return { ok: true, path: r.filePath }; } catch (err) { return { ok: false, canceled: false, error: (err as Error).message }; }
  };
  handle('files:saveText', (e, r) => {
    const q = r as Parameters<NrfApi['files']['saveText']>[0];
    if (q.extension !== 'json' && q.extension !== 'csv') throw new Error('Invalid extension');
    const content = text(q.content, 100_000_000);
    return save(e, fileName(q.name, q.extension), q.extension, async () => content);
  });
  handle('files:savePdf', (e, r) => {
    const q = r as Parameters<NrfApi['files']['savePdf']>[0];
    const html = text(q.html, 5_000_000);
    return save(e, fileName(q.name, 'pdf'), 'pdf', () => renderPdf(html));
  });
  handle('files:openProject', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      if ((await stat(r.filePaths[0])).size > MAX_IMPORT_BYTES) return { ok: false, canceled: false, error: 'File is larger than 20 MB' };
      const parsed = parseProjectText(await readFile(r.filePaths[0], 'utf8'));
      return parsed.ok ? parsed : { ok: false, canceled: false, error: parsed.error };
    } catch (err) { return { ok: false, canceled: false, error: (err as Error).message }; }
  });
}
