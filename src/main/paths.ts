import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const isWin = process.platform === 'win32';

function norm(p: string): string {
  const r = path.resolve(p);
  return isWin ? r.toLowerCase() : r;
}

/**
 * Resolves a path given relative to `root` and refuses anything that lands
 * outside it. Every path that comes from the renderer goes through here.
 */
export function resolveInside(root: string, rel: string): string {
  const base = path.resolve(root);
  const abs = path.resolve(base, rel.replace(/\//g, path.sep));
  const b = norm(base);
  const a = norm(abs);
  if (a !== b && !a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)) {
    throw new Error('Path outside folder');
  }
  return abs;
}

/** Path of `abs` relative to `root`, with forward slashes. */
export function toRel(root: string, abs: string): string {
  return path.relative(path.resolve(root), path.resolve(abs)).split(path.sep).join('/');
}

/** Stable short id for a folder, used to name its build and snapshot dirs. */
export function folderHash(root: string): string {
  const resolved = path.resolve(root).replace(/[\\/]+$/, '');
  const key = isWin ? resolved.toLowerCase() : resolved;
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** App data dirs. TEXPANE_DATA_DIR overrides the base (tests, e2e). */
export function dataDirs(): { base: string; build: string; snapshots: string } {
  const base =
    process.env.TEXPANE_DATA_DIR ??
    path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'TexPane');
  return { base, build: path.join(base, 'build'), snapshots: path.join(base, 'snapshots') };
}
