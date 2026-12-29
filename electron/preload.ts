import { contextBridge, ipcRenderer } from 'electron';
import type { NrfApi } from '../src/types/ipc';

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<never>;
const api: NrfApi = {
  projects: { list: call('projects:list'), get: call('projects:get'), save: call('projects:save'), remove: call('projects:remove'), versions: call('projects:versions'), getVersion: call('projects:getVersion') },
  runs: { save: call('runs:save'), list: call('runs:list'), packets: call('runs:packets'), remove: call('runs:remove') },
  reports: { save: call('reports:save'), list: call('reports:list'), remove: call('reports:remove') },
  settings: { get: call('settings:get'), set: call('settings:set') },
  files: { saveText: call('files:saveText'), savePdf: call('files:savePdf'), openProject: call('files:openProject') },
  app: { setDirty: (dirty, lang) => ipcRenderer.send('app:dirty', dirty === true, lang === 'ar' ? 'ar' : 'en') },
};
contextBridge.exposeInMainWorld('nrf', api);
