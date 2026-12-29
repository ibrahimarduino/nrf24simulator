import type { ProjectFile } from './network';
import type { PacketRecord, Totals } from './simulation';
import type { TestReport } from './testbench';

export type ProjectKind = 'project' | 'template' | 'scenario';
export interface ProjectSummary { id: number; name: string; kind: ProjectKind; createdAt: string; updatedAt: string; nodeCount: number }
export interface VersionSummary { id: number; projectId: number; createdAt: string; nodeCount: number }
export interface RunSummary { id: number; projectName: string; createdAt: string; durationUs: number; totals: Totals; packetCount: number }
export interface ReportSummary { id: number; createdAt: string; report: TestReport }
export type FileResult = { ok: true; path: string } | { ok: false; canceled: boolean; error?: string };

/** Everything the renderer may ask of the main process. */
export interface NrfApi {
  projects: {
    list(kind: ProjectKind): Promise<ProjectSummary[]>;
    get(id: number): Promise<ProjectFile | null>;
    /** Omit id to create. Each save of an existing project keeps the previous state as a version. */
    save(req: { id: number | null; kind: ProjectKind; project: ProjectFile }): Promise<number>;
    remove(id: number): Promise<void>;
    versions(id: number): Promise<VersionSummary[]>;
    getVersion(versionId: number): Promise<ProjectFile | null>;
  };
  runs: {
    save(req: { projectName: string; durationUs: number; totals: Totals; packets: PacketRecord[] }): Promise<number>;
    list(): Promise<RunSummary[]>;
    packets(id: number): Promise<PacketRecord[]>;
    remove(id: number): Promise<void>;
  };
  reports: { save(report: TestReport): Promise<number>; list(): Promise<ReportSummary[]>; remove(id: number): Promise<void> };
  settings: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  files: {
    saveText(req: { name: string; extension: 'json' | 'csv'; content: string }): Promise<FileResult>;
    savePdf(req: { name: string; html: string }): Promise<FileResult>;
    openProject(): Promise<{ ok: true; project: ProjectFile } | { ok: false; canceled: boolean; error?: string }>;
  };
  app: { setDirty(dirty: boolean, lang: 'ar' | 'en'): void };
}
