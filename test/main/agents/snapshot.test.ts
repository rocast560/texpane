import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataDirs, folderHash } from '../../../src/main/paths';
import { diffSnapshot, pruneSnapshots, restoreSnapshot, takeSnapshot } from '../../../src/main/agents/snapshot';

let tmp: string;
let root: string;
const oldEnv = process.env.TEXPANE_DATA_DIR;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'texpane-snap-'));
  process.env.TEXPANE_DATA_DIR = path.join(tmp, 'data');
  root = path.join(tmp, 'My Résumé');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(root, 'a.tex'), 'one');
  fs.writeFileSync(path.join(root, 'sub', 'b.tex'), 'two');
  fs.writeFileSync(path.join(root, 'a.aux'), 'build');
  fs.writeFileSync(path.join(root, 'node_modules', 'x.js'), 'x');
});

afterEach(() => {
  if (oldEnv === undefined) delete process.env.TEXPANE_DATA_DIR;
  else process.env.TEXPANE_DATA_DIR = oldEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('snapshots', () => {
  it('reports modified, created and deleted files', async () => {
    const { id } = await takeSnapshot(root);
    const m = JSON.parse(fs.readFileSync(path.join(dataDirs().snapshots, folderHash(root), id, 'manifest.json'), 'utf8'));
    expect(Object.keys(m.files).sort()).toEqual(['a.tex', 'sub/b.tex']);
    expect(m.files['a.tex']).toMatchObject({ size: 3 });
    expect(await diffSnapshot(root, id)).toEqual({ changed: [], created: [], deleted: [] });

    fs.writeFileSync(path.join(root, 'a.tex'), 'ONE!');
    fs.writeFileSync(path.join(root, 'c.tex'), 'new');
    fs.rmSync(path.join(root, 'sub', 'b.tex'));
    expect(await diffSnapshot(root, id)).toEqual({ changed: ['a.tex'], created: ['c.tex'], deleted: ['sub/b.tex'] });
  });

  it('restores modified and deleted files and trashes created ones', async () => {
    const { id } = await takeSnapshot(root);
    fs.writeFileSync(path.join(root, 'a.tex'), 'ONE!');
    fs.writeFileSync(path.join(root, 'c.tex'), 'new');
    fs.rmSync(path.join(root, 'sub', 'b.tex'));
    const trashed: string[] = [];
    const r = await restoreSnapshot(root, id, async (abs) => {
      trashed.push(abs);
    });
    expect(r).toEqual({ restored: ['a.tex', 'sub/b.tex'], trashed: ['c.tex'] });
    expect(fs.readFileSync(path.join(root, 'a.tex'), 'utf8')).toBe('one');
    expect(fs.readFileSync(path.join(root, 'sub', 'b.tex'), 'utf8')).toBe('two');
    expect(trashed).toEqual([path.join(root, 'c.tex')]);
    // The pre-restore state was snapshotted too.
    const dirs = fs.readdirSync(path.join(dataDirs().snapshots, folderHash(root)));
    expect(dirs).toHaveLength(2);
  });

  it('lists files over 20 MB as skipped', async () => {
    fs.writeFileSync(path.join(root, 'big.bin'), Buffer.alloc(21 * 1024 * 1024));
    const { id, skippedLarge } = await takeSnapshot(root);
    expect(skippedLarge).toEqual(['big.bin']);
    expect((await diffSnapshot(root, id)).created).toEqual([]);
  });

  it('prunes to the newest 30', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 32; i++) ids.push((await takeSnapshot(root)).id);
    await pruneSnapshots(root);
    const left = fs.readdirSync(path.join(dataDirs().snapshots, folderHash(root))).sort();
    expect(left).toHaveLength(30);
    expect(left).toEqual([...ids].sort().slice(2));
  });
});
