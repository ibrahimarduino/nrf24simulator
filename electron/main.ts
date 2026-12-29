import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AppDatabase } from '../database/Database';
import { registerIpc } from './ipc/register';

const DEV_URL = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const ORIGIN = DEV_URL ? new URL(DEV_URL).origin : 'app://bundle';
const DIST = path.join(__dirname, '../dist');
const CSP = ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:", "connect-src 'self' data:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');

// A real origin instead of file://, so that module workers and the CSP work normally.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (process.env.NRF24_USER_DATA) app.setPath('userData', process.env.NRF24_USER_DATA);

let win: BrowserWindow | null = null;
let db: AppDatabase | null = null;
let dirty = false, lang: 'ar' | 'en' = 'en';

function serveBundle() {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (url.host !== 'bundle' || !file.startsWith(DIST + path.sep)) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(res.headers);
      headers.set('Content-Security-Policy', CSP);
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(res.body, { status: res.status, headers });
    } catch { return new Response('Not found', { status: 404 }); }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 620, backgroundColor: '#111214', show: false, title: 'NRF24 Network Simulator',
    icon: path.join(__dirname, '../assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('close', (e) => {
    if (!dirty || !win) return;
    const ar = lang === 'ar';
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', cancelId: 1, defaultId: 1, noLink: true,
      buttons: ar ? ['إغلاق دون حفظ', 'رجوع'] : ['Close without saving', 'Go back'],
      message: ar ? 'في المشروع تغييرات غير محفوظة.' : 'The project has unsaved changes.',
    });
    if (choice !== 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
  void win.loadURL(DEV_URL ?? 'app://bundle/');
}

app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Reloading the app itself is fine (Vite does it in development); going anywhere else is not.
  contents.on('will-navigate', (e) => { if (!e.url.startsWith(`${ORIGIN}/`)) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    if (!DEV_URL) serveBundle();
    db = new AppDatabase(path.join(app.getPath('userData'), 'simulator.db'));
    registerIpc(db, (e) => e.senderFrame !== null && e.senderFrame === win?.webContents.mainFrame && e.senderFrame.url.startsWith(`${ORIGIN}/`));
    ipcMain.on('app:dirty', (e, d: unknown, l: unknown) => { if (e.sender === win?.webContents) { dirty = d === true; lang = l === 'ar' ? 'ar' : 'en'; } });
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  }).catch((e: Error) => { dialog.showErrorBox('NRF24 Network Simulator', e.message); app.exit(1); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => db?.close());
}
