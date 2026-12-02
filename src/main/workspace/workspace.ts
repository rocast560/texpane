import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { resolveInside, toRel } from '../paths';
import type { FolderInfo, FsChange, TreeEntry } from '../../shared/api';

const HIDDEN_DIRS = new Set(['.git', 'node_modules']);
const HIDDEN_FILES = new Set(['.DS_Store']);
const BUILD_EXTS = [
  '.aux', '.log', '.out', '.toc', '.fls', '.fdb_latexmk', '.synctex.gz',
  '.bbl', '.blg', '.bcf', '.run.xml', '.xdv',
];
const SUPPRESS_MS = 5000;

function isHiddenName(name: string): boolean {
  if (HIDDEN_DIRS.has(name) || HIDDEN_FILES.has(name)) return true;
  const lower = name.toLowerCase();
  return BUILD_EXTS.some((e) => lower.endsWith(e));
}

function sha1(buf: Buffer): string {
  return createHash('sha1').update(buf).digest('hex');
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

interface FileFormat {
  eol: '\n' | '\r\n';
  bom: boolean;
}

export interface WorkspaceOptions {
  trashFn?: (abs: string) => Promise<void>;
}

async function defaultTrash(abs: string): Promise<void> {
  // Lazy so the module loads under vitest without Electron.
  const { shell } = await import('electron');
  await shell.trashItem(abs);
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * Renames tmp over target. On Windows the rename fails while another process
 * (the TeX engine, a sync client, antivirus) has the target open, so retry
 * briefly and then fall back to writing in place rather than losing the save.
 */
async function replaceFile(tmp: string, target: string, bytes: Buffer): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, target);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (!LOCKED.has(code)) throw err;
      if (attempt >= 8) break;
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
  await fs.writeFile(target, bytes);
  await fs.rm(tmp, { force: true });
}

export class Workspace extends EventEmitter {
  readonly root: string;
  private mainFile: string | null = null;
  private formats = new Map<string, FileFormat>();
  private ownWrites = new Map<string, { hash: string; timer: NodeJS.Timeout }>();
  private watcher: FSWatcher | null = null;
  private trashFn: (abs: string) => Promise<void>;

  constructor(root: string, opts: WorkspaceOptions = {}) {
    super();
    this.root = path.resolve(root);
    this.trashFn = opts.trashFn ?? defaultTrash;
  }

  static async open(
    root: string,
    preferredMain?: string | null,
    opts: WorkspaceOptions = {},
  ): Promise<Workspace> {
    const ws = new Workspace(root, opts);
    const st = await fs.stat(ws.root);
    if (!st.isDirectory()) throw new Error('Not a folder');
    if (preferredMain) {
      try {
        if (await exists(resolveInside(ws.root, preferredMain))) ws.mainFile = preferredMain;
      } catch {
        // ignore a stale or invalid saved path
      }
    }
    if (!ws.mainFile) ws.mainFile = await ws.detectMainFile();
    return ws;
  }

  info(): FolderInfo {
    return { root: this.root, name: path.basename(this.root) || this.root, mainFile: this.mainFile };
  }

  async list(rel: string): Promise<TreeEntry[]> {
    const dir = resolveInside(this.root, rel);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out: TreeEntry[] = [];
    for (const e of entries) {
      if (isHiddenName(e.name)) continue;
      const isDir = e.isDirectory();
      if (!isDir && !e.isFile()) continue;
      out.push({ name: e.name, path: toRel(this.root, path.join(dir, e.name)), kind: isDir ? 'dir' : 'file' });
    }
    out.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return out;
  }

  async read(rel: string): Promise<string> {
    const abs = resolveInside(this.root, rel);
    let text = (await fs.readFile(abs)).toString('utf8');
    const bom = text.charCodeAt(0) === 0xfeff;
    if (bom) text = text.slice(1);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    this.formats.set(toRel(this.root, abs), { eol, bom });
    return text.replace(/\r\n/g, '\n');
  }

  async write(rel: string, content: string): Promise<void> {
    const abs = resolveInside(this.root, rel);
    const key = toRel(this.root, abs);
    const fmt = this.formats.get(key) ?? { eol: '\n', bom: false };
    let text = content.replace(/\r\n/g, '\n');
    if (fmt.eol === '\r\n') text = text.replace(/\n/g, '\r\n');
    const bytes = Buffer.from((fmt.bom ? '﻿' : '') + text, 'utf8');
    this.markOwnWrite(key, bytes);
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${randomBytes(4).toString('hex')}.tmp`);
    try {
      await fs.writeFile(tmp, bytes);
      await replaceFile(tmp, abs, bytes);
    } catch (err) {
      this.clearOwnWrite(key);
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  async createFile(rel: string, content = ''): Promise<void> {
    const abs = resolveInside(this.root, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const bytes = Buffer.from(content, 'utf8');
    const key = toRel(this.root, abs);
    this.markOwnWrite(key, bytes);
    try {
      await fs.writeFile(abs, bytes, { flag: 'wx' });
    } catch (err) {
      this.clearOwnWrite(key);
      throw err;
    }
  }

  async createDir(rel: string): Promise<void> {
    await fs.mkdir(resolveInside(this.root, rel), { recursive: true });
  }

  async rename(from: string, to: string): Promise<void> {
    const a = resolveInside(this.root, from);
    const b = resolveInside(this.root, to);
    if (await exists(b)) throw new Error('Target already exists');
    await fs.mkdir(path.dirname(b), { recursive: true });
    await fs.rename(a, b);
    const fa = toRel(this.root, a);
    const fmt = this.formats.get(fa);
    if (fmt) {
      this.formats.delete(fa);
      this.formats.set(toRel(this.root, b), fmt);
    }
    if (this.mainFile === fa) this.mainFile = toRel(this.root, b);
  }

  async trash(rel: string): Promise<void> {
    const abs = resolveInside(this.root, rel);
    await this.trashFn(abs);
    this.formats.delete(toRel(this.root, abs));
  }

  setMainFile(rel: string): FolderInfo {
    resolveInside(this.root, rel);
    this.mainFile = rel;
    return this.info();
  }

  async detectMainFile(): Promise<string | null> {
    let level: string[] = [''];
    for (let depth = 0; depth <= 3 && level.length; depth++) {
      const next: string[] = [];
      for (const dirRel of level) {
        let entries;
        try {
          entries = await fs.readdir(resolveInside(this.root, dirRel), { withFileTypes: true });
        } catch {
          continue;
        }
        entries.sort((x, y) => x.name.toLowerCase().localeCompare(y.name.toLowerCase()));
        for (const e of entries) {
          const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
          if (e.isDirectory()) {
            if (!isHiddenName(e.name)) next.push(rel);
          } else if (e.isFile() && e.name.toLowerCase().endsWith('.tex')) {
            try {
              const text = await fs.readFile(resolveInside(this.root, rel), 'utf8');
              if (text.includes('\\documentclass')) return rel;
            } catch {
              // unreadable file, keep looking
            }
          }
        }
      }
      level = next;
    }
    return null;
  }

  startWatching(): void {
    if (this.watcher) return;
    this.watcher = watch(this.root, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
      ignored: (p: string) => {
        const name = path.basename(p);
        return isHiddenName(name) || name.endsWith('.tmp');
      },
    });
    const emit = (kind: FsChange['kind']) => (abs: string) => {
      void this.handle(kind, abs);
    };
    this.watcher
      .on('add', emit('add'))
      .on('change', emit('change'))
      .on('unlink', emit('unlink'))
      .on('addDir', emit('addDir'))
      .on('unlinkDir', emit('unlinkDir'))
      .on('error', () => {});
  }

  async close(): Promise<void> {
    for (const { timer } of this.ownWrites.values()) clearTimeout(timer);
    this.ownWrites.clear();
    const w = this.watcher;
    this.watcher = null;
    if (w) await w.close();
  }

  private async handle(kind: FsChange['kind'], abs: string): Promise<void> {
    const rel = toRel(this.root, abs);
    if (!rel || rel.startsWith('..')) return;
    if (kind === 'add' || kind === 'change') {
      const own = this.ownWrites.get(rel);
      if (own) {
        try {
          if (sha1(await fs.readFile(abs)) === own.hash) {
            this.clearOwnWrite(rel);
            return;
          }
        } catch {
          // file vanished; report it below
        }
      }
    }
    this.emit('change', { kind, path: rel } satisfies FsChange);
  }

  private markOwnWrite(rel: string, bytes: Buffer): void {
    this.clearOwnWrite(rel);
    const timer = setTimeout(() => this.ownWrites.delete(rel), SUPPRESS_MS);
    timer.unref();
    this.ownWrites.set(rel, { hash: sha1(bytes), timer });
  }

  private clearOwnWrite(rel: string): void {
    const cur = this.ownWrites.get(rel);
    if (cur) clearTimeout(cur.timer);
    this.ownWrites.delete(rel);
  }
}
