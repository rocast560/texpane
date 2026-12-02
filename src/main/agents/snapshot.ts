import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDirs, folderHash, resolveInside, toRel } from '../paths';

const MAX_BYTES = 20 * 1024 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
// TeX build products; the app builds elsewhere but a user's own latexmk run may leave these.
const BUILD_EXT =
  /\.(aux|log|out|toc|lof|lot|fls|fdb_latexmk|synctex\.gz|synctex|bbl|blg|bcf|run\.xml|nav|snm|vrb|xdv|idx|ilg|ind)$/i;

interface FileMeta {
  size: number;
  mtimeMs: number;
  sha1: string;
}

interface Manifest {
  root: string;
  createdAt: string;
  files: Record<string, FileMeta>;
  skippedLarge?: string[];
}

interface Walked {
  files: { rel: string; abs: string; size: number; mtimeMs: number }[];
  skippedLarge: string[];
}

async function walk(root: string): Promise<Walked> {
  const files: Walked['files'] = [];
  const skippedLarge: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await visit(abs);
      } else if (e.isFile()) {
        if (BUILD_EXT.test(e.name)) continue;
        let st: fs.Stats;
        try {
          st = await fs.promises.stat(abs);
        } catch {
          continue;
        }
        const rel = toRel(root, abs);
        if (st.size > MAX_BYTES) skippedLarge.push(rel);
        else files.push({ rel, abs, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  };
  await visit(root);
  return { files, skippedLarge };
}

async function sha1Of(abs: string): Promise<string> {
  return createHash('sha1').update(await fs.promises.readFile(abs)).digest('hex');
}

function snapRoot(root: string): string {
  return path.join(dataDirs().snapshots, folderHash(root));
}

function snapDir(root: string, id: string): string {
  return path.join(snapRoot(root), id);
}

function newId(root: string): string {
  const base = new Date().toISOString().replace(/[-:T.Z]/g, '');
  let id = base;
  for (let n = 1; fs.existsSync(snapDir(root, id)); n++) id = `${base}-${String(n).padStart(3, '0')}`;
  return id;
}

async function readManifest(root: string, id: string): Promise<Manifest> {
  return JSON.parse(await fs.promises.readFile(path.join(snapDir(root, id), 'manifest.json'), 'utf8'));
}

export async function takeSnapshot(root: string): Promise<{ id: string; skippedLarge: string[] }> {
  const id = newId(root);
  const dir = snapDir(root, id);
  const filesDir = path.join(dir, 'files');
  await fs.promises.mkdir(filesDir, { recursive: true });
  const { files, skippedLarge } = await walk(root);
  const manifest: Manifest = { root, createdAt: new Date().toISOString(), files: {}, skippedLarge };
  for (const f of files) {
    const dest = path.join(filesDir, ...f.rel.split('/'));
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    try {
      await fs.promises.copyFile(f.abs, dest);
      manifest.files[f.rel] = { size: f.size, mtimeMs: f.mtimeMs, sha1: await sha1Of(dest) };
    } catch {
      // vanished or locked while copying; leave it out of the manifest
    }
  }
  await fs.promises.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { id, skippedLarge };
}

export async function diffSnapshot(
  root: string,
  id: string,
): Promise<{ changed: string[]; created: string[]; deleted: string[] }> {
  const manifest = await readManifest(root, id);
  const { files } = await walk(root);
  const changed: string[] = [];
  const created: string[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    seen.add(f.rel);
    const m = manifest.files[f.rel];
    if (!m) {
      created.push(f.rel);
    } else if (m.size !== f.size || m.mtimeMs !== f.mtimeMs) {
      // mtime moved or size differs; only content decides
      if (m.size !== f.size || m.sha1 !== (await sha1Of(f.abs))) changed.push(f.rel);
    }
  }
  const deleted = Object.keys(manifest.files).filter((rel) => !seen.has(rel));
  return { changed: changed.sort(), created: created.sort(), deleted: deleted.sort() };
}

export async function restoreSnapshot(
  root: string,
  id: string,
  trashFn: (abs: string) => Promise<void>,
): Promise<{ restored: string[]; trashed: string[] }> {
  const diff = await diffSnapshot(root, id);
  // Safety copy of the current state so an undo can itself be recovered.
  await takeSnapshot(root);
  const filesDir = path.join(snapDir(root, id), 'files');
  const restored: string[] = [];
  const trashed: string[] = [];
  for (const rel of [...diff.changed, ...diff.deleted]) {
    const src = path.join(filesDir, ...rel.split('/'));
    const dest = resolveInside(root, rel);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.texpane-restore`;
    await fs.promises.copyFile(src, tmp);
    await fs.promises.rename(tmp, dest);
    restored.push(rel);
  }
  for (const rel of diff.created) {
    await trashFn(resolveInside(root, rel));
    trashed.push(rel);
  }
  return { restored, trashed };
}

export async function pruneSnapshots(root: string, keep = 30): Promise<void> {
  let names: string[];
  try {
    names = (await fs.promises.readdir(snapRoot(root), { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return;
  }
  for (const name of names.slice(0, Math.max(0, names.length - keep))) {
    await fs.promises.rm(path.join(snapRoot(root), name), { recursive: true, force: true });
  }
}
