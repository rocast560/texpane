import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import {
  IPC,
  invokeChannel,
  type ChatRequest,
  type CliStatus,
  type EngineChoice,
  type FolderInfo,
  type FsChange,
  type InvokeName,
  type Settings,
  type TexStatus,
} from '@shared/api';
import { resolveInside } from './paths';
import { SettingsStore } from './settings';
import { Workspace } from './workspace/workspace';
import { detectTex } from './tex/detect';
import { pickEngine } from './tex/engine';
import { compileTex } from './tex/compile';
import { CompileService } from './tex/compileService';
import { detectClis } from './agents/detect';
import { AgentRunner } from './agents/runner';
import { listTemplates, templateBody } from './templates';

// Tests point these at temp folders so they never touch the user's settings.
if (process.env.TEXPANE_USER_DATA) app.setPath('userData', process.env.TEXPANE_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const COMPILE_TRIGGER = /\.(tex|cls|sty|bib|bst|png|jpe?g|pdf|eps|ttf|otf)$/i;

let win: BrowserWindow | null = null;
let workspace: Workspace | null = null;
let texStatusPromise: Promise<TexStatus> | null = null;
let clis: CliStatus[] = [];
let settings: SettingsStore;
// Saves still running; quitting waits for them so the last keystrokes are kept.
const pendingWrites = new Set<Promise<void>>();

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function texStatus(): Promise<TexStatus> {
  texStatusPromise ??= detectTex();
  return texStatusPromise;
}

function requireWorkspace(): Workspace {
  if (!workspace) throw new Error('No folder is open');
  return workspace;
}

function mainPdfName(): string | null {
  const main = workspace?.info().mainFile;
  return main ? path.basename(main).replace(/\.tex$/i, '.pdf').toLowerCase() : null;
}

const compiler = new CompileService({
  compile: compileTex,
  texStatus,
  getTarget: () => {
    if (!workspace) return null;
    const info = workspace.info();
    if (!info.mainFile) return null;
    let source = '';
    try {
      source = fs.readFileSync(resolveInside(workspace.root, info.mainFile), 'utf8');
    } catch {
      return null;
    }
    const choice: EngineChoice = settings.get().engineByFolder[workspace.root] ?? 'auto';
    return { root: workspace.root, mainRel: info.mainFile, engine: pickEngine(source, choice) };
  },
});
compiler.on('start', (seq: number) => send(IPC.events.compileStart, seq));
compiler.on('result', (r) => send(IPC.events.compile, r));

const runner = new AgentRunner({
  getRoot: () => workspace?.root ?? null,
  getMainFile: () => workspace?.info().mainFile ?? null,
  getCli: (id) => clis.find((c) => c.id === id),
  getModel: (id) => settings.get().models[id] ?? '',
  latestCompile: () => compiler.latest(),
  trashFn: (abs) => shell.trashItem(abs),
});
runner.on('event', (e) => send(IPC.events.agentEvent, e));

async function openFolder(root: string): Promise<FolderInfo> {
  const resolved = path.resolve(root);
  if (!fs.statSync(resolved).isDirectory()) throw new Error('Not a folder');
  await runner.stop();
  await workspace?.close();
  const s = settings.get();
  const ws = await Workspace.open(resolved, s.mainFileByFolder[resolved] ?? null);
  ws.on('change', (e: FsChange) => {
    send(IPC.events.fsChange, e);
    if (COMPILE_TRIGGER.test(e.path) && path.basename(e.path).toLowerCase() !== mainPdfName()) {
      compiler.request();
    }
  });
  ws.startWatching();
  workspace = ws;
  settings.addRecent(resolved);
  settings.update({ lastFolder: resolved });
  const info = ws.info();
  win?.setTitle(`TexPane - ${info.name}`);
  void compiler.now();
  return info;
}

const handlers: Record<InvokeName, (...args: any[]) => unknown> = {
  openFolderDialog: async () => {
    const r = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return openFolder(r.filePaths[0]);
  },
  openFolder: (root: string) => openFolder(root),
  currentFolder: () => workspace?.info() ?? null,
  listDir: (rel: string) => requireWorkspace().list(rel),
  readFile: (rel: string) => requireWorkspace().read(rel),
  writeFile: async (rel: string, content: string) => {
    const write = requireWorkspace().write(rel, content);
    pendingWrites.add(write);
    try {
      await write;
    } finally {
      pendingWrites.delete(write);
    }
    if (COMPILE_TRIGGER.test(rel)) compiler.request();
  },
  createFile: (rel: string, content?: string) => requireWorkspace().createFile(rel, content ?? ''),
  createDir: (rel: string) => requireWorkspace().createDir(rel),
  rename: (from: string, to: string) => requireWorkspace().rename(from, to),
  trash: (rel: string) => requireWorkspace().trash(rel),
  setMainFile: (rel: string) => {
    const ws = requireWorkspace();
    const info = ws.setMainFile(rel);
    const s = settings.get();
    settings.update({ mainFileByFolder: { ...s.mainFileByFolder, [ws.root]: rel } });
    void compiler.now();
    return info;
  },
  texStatus: () => texStatus(),
  compileNow: () => compiler.now(),
  latestCompile: () => ({ latest: compiler.latest(), lastGood: compiler.lastGood() }),
  setEngine: (engine: EngineChoice) => {
    const ws = requireWorkspace();
    const s = settings.get();
    settings.update({ engineByFolder: { ...s.engineByFolder, [ws.root]: engine } });
    void compiler.now();
  },
  exportPdf: async () => {
    const ws = requireWorkspace();
    const good = compiler.lastGood();
    if (!good?.pdf) throw new Error('Nothing has compiled yet');
    const mainAbs = resolveInside(ws.root, good.mainFile);
    const defaultPath = mainAbs.replace(/\.tex$/i, '.pdf');
    const opts = { defaultPath, filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, good.pdf);
    return r.filePath;
  },
  detectClis: async () => {
    clis = await detectClis();
    return clis;
  },
  sendChat: async (req: ChatRequest) => {
    if (!clis.length) clis = await detectClis();
    return runner.send(req);
  },
  stopChat: () => runner.stop(),
  newChat: () => runner.newChat(),
  undoTurn: (snapshotId: string) => runner.undo(snapshotId),
  listTemplates: () => listTemplates(),
  createFromTemplate: (id: string, rel: string) => requireWorkspace().createFile(rel, templateBody(id)),
  getSettings: () => settings.get(),
  updateSettings: (patch: Partial<Settings>) => settings.update(patch),
  openExternal: async (url: string) => {
    if (!/^https:\/\//i.test(url)) throw new Error('Only https links can be opened');
    await shell.openExternal(url);
  },
};

for (const name of IPC.invoke) {
  ipcMain.handle(invokeChannel(name), (_e, ...args: unknown[]) => handlers[name](...args));
}

// In a packaged build the exe carries the icon; in development use the source PNG.
const devIcon = path.join(__dirname, '../../build/icon.png');

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#262626',
    autoHideMenuBar: true,
    title: workspace ? `TexPane - ${workspace.info().name}` : 'TexPane',
    ...(fs.existsSync(devIcon) ? { icon: devIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Keep the folder name in the title instead of the page <title>.
  w.on('page-title-updated', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => {
    if (!process.env.ELECTRON_RENDERER_URL || !url.startsWith(process.env.ELECTRON_RENDERER_URL)) e.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) {
    void w.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void w.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  return w;
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

void app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'));
  void texStatus();
  void detectClis().then((r) => (clis = r));
  const startFolder = process.env.TEXPANE_OPEN ?? settings.get().lastFolder;
  if (startFolder && fs.existsSync(startFolder)) {
    try {
      await openFolder(startFolder);
    } catch {
      // Start on the welcome screen if the last folder can't be opened.
    }
  }
  win = createWindow();
});

let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  e.preventDefault();
  void Promise.allSettled([...pendingWrites, runner.stop()])
    .then(() => workspace?.close())
    .finally(() => app.quit());
});

app.on('window-all-closed', () => {
  app.quit();
});
