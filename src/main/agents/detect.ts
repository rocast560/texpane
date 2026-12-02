import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CliStatus, ProviderId } from '../../shared/api';
import { runCapture } from '../proc';

export { INSTALL_URLS } from '../../shared/api';

const USER_KEY = 'HKCU\\Environment';
const MACHINE_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';

function expandVars(s: string): string {
  return s.replace(/%([^%]+)%/g, (m, name: string) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? (process.env[key] ?? m) : m;
  });
}

async function regPath(key: string): Promise<string> {
  const r = await runCapture('reg', ['query', key, '/v', 'Path'], 5000);
  if (r.code !== 0) return '';
  const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(r.stdout);
  return m ? m[1].trim() : '';
}

/** Current PATH plus the user and machine Path from the registry, so a CLI installed after login is found. */
export async function refreshedPath(): Promise<string> {
  const current = process.env.PATH ?? process.env.Path ?? '';
  if (process.platform !== 'win32') return current;
  const [user, machine] = await Promise.all([regPath(USER_KEY), regPath(MACHINE_KEY)]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of [current, machine, user].join(path.delimiter).split(path.delimiter)) {
    const p = expandVars(part.trim());
    if (!p) continue;
    const k = p.toLowerCase().replace(/[\\/]+$/, '');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out.join(path.delimiter);
}

function knownPaths(id: ProviderId): string[] {
  const appData = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return id === 'claude'
    ? [path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(appData, 'npm', 'claude.cmd')]
    : [
        path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
        path.join(appData, 'npm', 'codex.cmd'),
      ];
}

async function locate(id: ProviderId, env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await runCapture('where.exe', [id], 10_000, { env });
  const hits = r.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && fs.existsSync(l));
  // An extensionless npm shim can't be spawned directly on Windows.
  const runnable = hits.find((h) => /\.(exe|cmd|bat)$/i.test(h));
  if (runnable) return runnable;
  for (const p of knownPaths(id)) if (fs.existsSync(p)) return p;
  return null;
}

async function detectOne(id: ProviderId, env: NodeJS.ProcessEnv): Promise<CliStatus> {
  try {
    const p = await locate(id, env);
    if (!p) return { id, installed: false, path: null, version: null };
    const v = await runCapture(p, ['--version'], 10_000, { env });
    const first = (v.stdout.split(/\r?\n/).find((l) => l.trim()) ?? '').trim();
    if (v.code !== 0 || !first) {
      return {
        id,
        installed: true,
        path: p,
        version: first || null,
        error: (v.stderr.trim() || 'Could not read the version').slice(0, 300),
      };
    }
    return { id, installed: true, path: p, version: first };
  } catch (err) {
    return { id, installed: false, path: null, version: null, error: String(err) };
  }
}

export async function detectClis(): Promise<CliStatus[]> {
  const env = { ...process.env, PATH: await refreshedPath() };
  return Promise.all((['claude', 'codex'] as ProviderId[]).map((id) => detectOne(id, env)));
}
