import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Workspace } from '../../src/main/workspace/workspace';
import type { FsChange } from '../../src/shared/api';

let dir: string;
let open: Workspace[] = [];
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'texpane-ws-'));
});
afterEach(async () => {
  for (const w of open) await w.close();
  open = [];
  await fs.rm(dir, { recursive: true, force: true });
});

async function ws(trashFn?: (abs: string) => Promise<void>): Promise<Workspace> {
  const w = await Workspace.open(dir, null, { trashFn });
  open.push(w);
  return w;
}

describe('Workspace', () => {
  it('lists dirs first and hides build files', async () => {
    await fs.writeFile(path.join(dir, 'b.tex'), '');
    await fs.writeFile(path.join(dir, 'a.aux'), '');
    await fs.writeFile(path.join(dir, 'A.cls'), '');
    await fs.mkdir(path.join(dir, 'sub'));
    await fs.mkdir(path.join(dir, '.git'));
    const names = (await (await ws()).list('')).map((e) => e.name);
    expect(names).toEqual(['sub', 'A.cls', 'b.tex']);
  });

  it('keeps CRLF and BOM on write', async () => {
    await fs.writeFile(path.join(dir, 'x.tex'), '﻿a\r\nb\r\n', 'utf8');
    const w = await ws();
    expect(await w.read('x.tex')).toBe('a\nb\n');
    await w.write('x.tex', 'a\nc\n');
    expect(await fs.readFile(path.join(dir, 'x.tex'), 'utf8')).toBe('﻿a\r\nc\r\n');
  });

  it('writes atomically', async () => {
    const w = await ws();
    await w.write('a.tex', 'hello');
    const files = await fs.readdir(dir);
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(files).toContain('a.tex');
  });

  it('suppresses watcher events for its own writes', async () => {
    const w = await ws();
    const events: FsChange[] = [];
    w.on('change', (e: FsChange) => events.push(e));
    w.startWatching();
    await new Promise((r) => setTimeout(r, 300));
    await w.write('a.tex', 'x');
    await new Promise((r) => setTimeout(r, 600));
    expect(events.filter((e) => e.path === 'a.tex')).toEqual([]);
    await fs.writeFile(path.join(dir, 'a.tex'), 'outside edit');
    await new Promise((r) => setTimeout(r, 800));
    expect(events.filter((e) => e.path === 'a.tex')).toEqual([{ kind: 'change', path: 'a.tex' }]);
  });

  it('detects the main file', async () => {
    await fs.writeFile(path.join(dir, 'notes.tex'), 'just notes');
    await fs.writeFile(path.join(dir, 'resume.tex'), '\\documentclass{article}');
    expect((await ws()).info().mainFile).toBe('resume.tex');
  });

  it('refuses paths outside the folder', async () => {
    await expect((await ws()).read('../x')).rejects.toThrow();
  });

  it('trash calls trashFn with the absolute path', async () => {
    await fs.writeFile(path.join(dir, 'a.tex'), '');
    const seen: string[] = [];
    const w = await ws(async (abs) => {
      seen.push(abs);
    });
    await w.trash('a.tex');
    expect(seen).toEqual([path.join(path.resolve(dir), 'a.tex')]);
  });
});
