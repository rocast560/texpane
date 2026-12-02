import type { EngineName, TexStatus } from '../../shared/api';
import { runCapture } from '../proc';

const ENGINES: EngineName[] = ['pdflatex', 'xelatex', 'lualatex'];
const isWin = process.platform === 'win32';

async function locate(name: string): Promise<string | null> {
  const r = await runCapture(isWin ? 'where.exe' : 'which', [name], 10_000);
  if (r.code !== 0) return null;
  const first = r.stdout.split(/\r?\n/).find((l) => l.trim());
  return first ? first.trim() : null;
}

/** Finds the TeX engines on PATH and tells MiKTeX from TeX Live. */
export async function detectTex(): Promise<TexStatus> {
  const found = await Promise.all(ENGINES.map(async (e) => [e, await locate(e)] as const));
  const engines: TexStatus['engines'] = {};
  for (const [name, p] of found) if (p) engines[name] = p;

  const probe = engines.pdflatex ?? engines.xelatex ?? engines.lualatex;
  if (!probe) return { found: false, distribution: null, version: null, engines };

  const r = await runCapture(probe, ['--version'], 15_000);
  const line = r.stdout.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
  let distribution: TexStatus['distribution'] = 'unknown';
  if (/MiKTeX/i.test(line)) distribution = 'miktex';
  else if (/TeX Live/i.test(line)) distribution = 'texlive';
  // "pdfTeX 3.14... (MiKTeX 26.1)" -> "MiKTeX 26.1"
  const version = /\(((?:MiKTeX|TeX Live)[^)]*)\)/i.exec(line)?.[1] ?? (line || null);
  return { found: true, distribution, version, engines };
}
