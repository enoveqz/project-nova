// NOVA desktop shell (Electron main process).
// Owns: native windows/menus, file system access, settings + API keys
// (encrypted with the OS keychain via safeStorage), and all network calls to
// AI providers, so secrets never reach the renderer.

import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, safeStorage, shell } from 'electron';

// Allow the software WebGL fallback on machines whose GPU is blocklisted.
// NOVA only loads its own bundled pages, so this does not expose untrusted web content.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { listModels, pullOllamaModel, streamChat, PROVIDER_DEFAULTS, type ProviderKind } from '../src/ai/providers';

const isDev = !!process.env.NOVA_DEV_URL;
const userDir = () => app.getPath('userData');
const settingsFile = () => join(userDir(), 'settings.json');
const recentFile = () => join(userDir(), 'recent.json');
const autosaveFile = () => join(userDir(), 'autosave.nova');

let win: BrowserWindow | null = null;

// ---------- Settings ----------

interface StoredSettings {
  active: ProviderKind;
  providers: Record<ProviderKind, { baseUrl: string; model: string; apiKeyEnc?: string }>;
}

function defaultSettings(): StoredSettings {
  return {
    active: 'ollama',
    providers: {
      ollama: { baseUrl: PROVIDER_DEFAULTS.ollama.baseUrl, model: PROVIDER_DEFAULTS.ollama.model },
      openai: { baseUrl: PROVIDER_DEFAULTS.openai.baseUrl, model: PROVIDER_DEFAULTS.openai.model },
      anthropic: { baseUrl: PROVIDER_DEFAULTS.anthropic.baseUrl, model: PROVIDER_DEFAULTS.anthropic.model },
    },
  };
}

function readSettings(): StoredSettings {
  try {
    const s = JSON.parse(readFileSync(settingsFile(), 'utf8'));
    const d = defaultSettings();
    return { ...d, ...s, providers: { ...d.providers, ...(s.providers ?? {}) } };
  } catch {
    return defaultSettings();
  }
}

function encrypt(v: string) {
  return safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(v).toString('base64') : 'plain:' + Buffer.from(v).toString('base64');
}
function decrypt(v?: string) {
  if (!v) return undefined;
  try {
    if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'));
    if (v.startsWith('plain:')) return Buffer.from(v.slice(6), 'base64').toString();
  } catch {
    return undefined;
  }
  return undefined;
}

/** What the renderer may see: never the key itself, only whether one is set. */
function publicSettings(s: StoredSettings) {
  const providers: any = {};
  for (const [k, p] of Object.entries(s.providers)) providers[k] = { baseUrl: p.baseUrl, model: p.model, hasKey: !!p.apiKeyEnc };
  return { active: s.active, providers };
}

function providerConfig(kind?: ProviderKind) {
  const s = readSettings();
  const k = kind ?? s.active;
  const p = s.providers[k];
  return { kind: k, baseUrl: p.baseUrl, model: p.model, apiKey: decrypt(p.apiKeyEnc) };
}

// ---------- Recent files ----------

function readRecent(): string[] {
  try {
    return JSON.parse(readFileSync(recentFile(), 'utf8')).filter((p: string) => existsSync(p));
  } catch {
    return [];
  }
}
function pushRecent(p: string) {
  const list = [p, ...readRecent().filter((x) => x !== p)].slice(0, 12);
  writeFileSync(recentFile(), JSON.stringify(list));
  app.addRecentDocument(p);
}

// ---------- Window ----------

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0a0a0f',
    title: 'NOVA',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // External links open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !(isDev && url.startsWith(process.env.NOVA_DEV_URL!))) e.preventDefault();
  });
  if (isDev) win.loadURL(process.env.NOVA_DEV_URL!);
  else win.loadFile(join(__dirname, '../dist/index.html'));
}

function sendMenu(cmd: string) {
  win?.webContents.send('menu', cmd);
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Datei',
      submenu: [
        { label: 'Neu', accelerator: 'CmdOrCtrl+N', click: () => sendMenu('new') },
        { label: 'Öffnen…', accelerator: 'CmdOrCtrl+O', click: () => sendMenu('open') },
        { label: 'Speichern', accelerator: 'CmdOrCtrl+S', click: () => sendMenu('save') },
        { label: 'Speichern unter…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendMenu('saveAs') },
        { type: 'separator' },
        { label: 'Bild importieren…', accelerator: 'CmdOrCtrl+Shift+K', click: () => sendMenu('importImage') },
        { label: 'SVG importieren…', click: () => sendMenu('importSvg') },
        { label: 'Exportieren…', accelerator: 'CmdOrCtrl+Shift+E', click: () => sendMenu('export') },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit', label: 'Beenden' },
      ],
    },
    {
      label: 'Bearbeiten',
      submenu: [
        { label: 'Rückgängig', accelerator: 'CmdOrCtrl+Z', click: () => sendMenu('undo') },
        { label: 'Wiederholen', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendMenu('redo') },
        { type: 'separator' },
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einfügen' },
        { role: 'selectAll', label: 'Alles auswählen' },
      ],
    },
    {
      label: 'Ansicht',
      submenu: [
        { label: '2D-Arbeitsbereich', accelerator: 'CmdOrCtrl+1', click: () => sendMenu('mode2d') },
        { label: '3D-Arbeitsbereich', accelerator: 'CmdOrCtrl+2', click: () => sendMenu('mode3d') },
        { label: 'KI-Assistent', accelerator: 'CmdOrCtrl+J', click: () => sendMenu('toggleChat') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
        ...(isDev || process.env.NOVA_DEVTOOLS ? [{ role: 'toggleDevTools' as const }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- IPC ----------

const aborters = new Map<string, AbortController>();

function registerIpc() {
  ipcMain.handle('project:open', async () => {
    const r = await dialog.showOpenDialog(win!, { filters: [{ name: 'NOVA-Projekt', extensions: ['nova'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const path = r.filePaths[0];
    pushRecent(path);
    return { path, content: readFileSync(path, 'utf8') };
  });
  ipcMain.handle('project:openPath', async (_e, path: string) => {
    if (typeof path !== 'string' || !path.endsWith('.nova') || !existsSync(path)) return null;
    pushRecent(path);
    return { path, content: readFileSync(path, 'utf8') };
  });
  ipcMain.handle('project:save', async (_e, content: string, path: string | null, saveAs: boolean) => {
    let target = path;
    if (!target || saveAs) {
      const r = await dialog.showSaveDialog(win!, { defaultPath: target ?? 'Projekt.nova', filters: [{ name: 'NOVA-Projekt', extensions: ['nova'] }] });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath.endsWith('.nova') ? r.filePath : r.filePath + '.nova';
    }
    // Write to a temp file first so a crash never leaves a half-written project.
    const tmp = target + '.tmp';
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, target);
    pushRecent(target);
    return target;
  });
  ipcMain.handle('file:save', async (_e, data: string, defaultName: string, encoding: 'utf8' | 'base64') => {
    const ext = defaultName.split('.').pop() ?? '';
    const r = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, Buffer.from(data, encoding));
    return r.filePath;
  });
  ipcMain.handle('file:exportPdf', async (_e, svg: string, width: number, height: number, defaultName: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    const html = `<!doctype html><html><head><style>@page{size:${width}px ${height}px;margin:0}html,body{margin:0;padding:0}svg{display:block}</style></head><body>${svg.replace(/^<\?xml[^>]*>/, '')}</body></html>`;
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const pdf = await pdfWin.webContents.printToPDF({ printBackground: true, pageSize: { width: width / 96, height: height / 96 }, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
    pdfWin.destroy();
    writeFileSync(r.filePath, pdf);
    return r.filePath;
  });
  ipcMain.handle('autosave:write', async (_e, content: string) => {
    mkdirSync(userDir(), { recursive: true });
    writeFileSync(autosaveFile(), content, 'utf8');
  });
  ipcMain.handle('autosave:read', async () => (existsSync(autosaveFile()) ? readFileSync(autosaveFile(), 'utf8') : null));
  ipcMain.handle('recent:list', async () => readRecent());

  ipcMain.handle('settings:get', async () => publicSettings(readSettings()));
  ipcMain.handle('settings:set', async (_e, s: any) => {
    const cur = readSettings();
    const next: StoredSettings = { active: s.active, providers: { ...cur.providers } };
    for (const k of Object.keys(next.providers) as ProviderKind[]) {
      const inc = s.providers?.[k];
      if (!inc) continue;
      next.providers[k] = { baseUrl: String(inc.baseUrl), model: String(inc.model), apiKeyEnc: cur.providers[k]?.apiKeyEnc };
      if (typeof inc.apiKey === 'string') next.providers[k].apiKeyEnc = inc.apiKey ? encrypt(inc.apiKey) : undefined;
    }
    mkdirSync(userDir(), { recursive: true });
    writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
    return publicSettings(next);
  });

  ipcMain.handle('system:hardware', async () => {
    let gpu: string | undefined;
    try {
      const info: any = await app.getGPUInfo('basic');
      gpu = info?.gpuDevice?.map((d: any) => d.deviceString || `${d.vendorId}:${d.deviceId}`).filter(Boolean).join(', ') || undefined;
    } catch {
      /* not available */
    }
    const c = cpus();
    return {
      platform: process.platform,
      arch: process.arch,
      cpus: c.length,
      cpuModel: c[0]?.model ?? '',
      totalMemGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
      freeMemGb: Math.round((freemem() / 1024 ** 3) * 10) / 10,
      gpu,
    };
  });

  ipcMain.handle('ai:stream', async (e, reqId: string, system: string, messages: any[]) => {
    const ac = new AbortController();
    aborters.set(reqId, ac);
    try {
      for await (const t of streamChat(providerConfig(), system, messages, ac.signal)) e.sender.send('ai:chunk', reqId, t);
    } catch (err: any) {
      if (ac.signal.aborted) return;
      throw new Error(err?.message ?? String(err));
    } finally {
      aborters.delete(reqId);
    }
  });
  ipcMain.on('ai:abort', (_e, reqId: string) => aborters.get(reqId)?.abort());
  ipcMain.handle('ai:models', async () => listModels(providerConfig()));
  ipcMain.handle('ai:pull', async (e, reqId: string, model: string) => {
    const cfg = providerConfig('ollama');
    for await (const p of pullOllamaModel(cfg.baseUrl, model)) e.sender.send('ai:pull', reqId, p);
    if (Notification.isSupported()) new Notification({ title: 'NOVA', body: `Modell ${model} ist bereit.` }).show();
  });

  ipcMain.on('window:title', (_e, t: string) => win?.setTitle(String(t).slice(0, 200)));
  ipcMain.on('notify', (_e, title: string, body: string) => {
    if (Notification.isSupported() && !win?.isFocused()) new Notification({ title, body }).show();
  });
}

app.whenReady().then(() => {
  registerIpc();
  buildMenu();
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Opening a .nova file from the OS (macOS) – forwarded to the renderer.
app.on('open-file', (e, path) => {
  e.preventDefault();
  if (win) win.webContents.send('menu', `openPath:${path}`);
});


