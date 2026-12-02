import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CompileResult, Diagnostic, EngineName, TexStatus } from '../../shared/api';
import { dataDirs, folderHash, resolveInside } from '../paths';
import { killTree, spawnCli } from '../proc';
import { needsRerun, pagesFromLog, parseLog } from './logParser';

const TIMEOUT_MS = 60_000;
const MAX_RUNS = 3;
const SKIP_DIRS = new Set(['.git', 'node_modules']);

interface RunOut {
  code: number | null;
  output: string;
}

/** Runs one tool. Resolves early (code null) when `stop()` reports abort or timeout. */
function runTool(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv | undefined,
  signal: AbortSignal,
  deadline: number,
): Promise<RunOut> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ code: null, output: '' });
    let output = '';
    let done = false;
    const child = spawnCli(cmd, args, { cwd, env });
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve({ code, output });
    };
    let killed = false;
    // Resolve only once the process has really exited: the next compile reuses
    // the same build folder, and a dying engine still holds main.pdf open.
    const kill = () => {
      if (killed || done) return;
      killed = true;
      void killTree(child.pid).then(() => {
        if (child.exitCode !== null || child.signalCode !== null) finish(null);
        else setTimeout(() => finish(null), 3000);
      });
    };
    const onAbort = () => kill();
    const timer = setTimeout(kill, Math.max(0, deadline - Date.now()));
    signal.addEventListener('abort', onAbort);
    child.stdin?.end();
    child.stdout?.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.on('error', (err) => {
      output += `Could not start ${cmd}: ${String(err)}\n`;
      finish(null);
    });
    child.on('close', (code) => finish(killed ? null : code));
  });
}

/** Mirrors subfolders (depth <= 4) so `\include{sub/x}` can write sub/x.aux in the build dir. */
function mirrorDirs(from: string, to: string, depth = 0): void {
  if (depth >= 4) return;
  let entries;
  try {
    entries = readdirSync(from, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
    const dst = path.join(to, e.name);
    mkdirSync(dst, { recursive: true });
    mirrorDirs(path.join(from, e.name), dst, depth + 1);
  }
}

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return '';
  }
}

export async function compileTex(opts: {
  root: string;
  mainRel: string;
  engine: EngineName;
  texStatus: TexStatus;
  signal: AbortSignal;
}): Promise<Omit<CompileResult, 'seq'>> {
  const { root, mainRel, engine, texStatus, signal } = opts;
  const started = Date.now();
  const deadline = started + TIMEOUT_MS;
  const base = { engine, mainFile: mainRel };
  const cancelled = (): Omit<CompileResult, 'seq'> => ({
    ...base,
    ok: false,
    cancelled: true,
    pdf: null,
    pages: null,
    durationMs: Date.now() - started,
    diagnostics: [],
    logTail: '',
  });
  if (signal.aborted) return cancelled();

  const mainAbs = resolveInside(root, mainRel);
  const mainDir = path.dirname(mainAbs);
  const mainName = path.basename(mainAbs);
  const stem = mainName.replace(/\.[^.]*$/, '');
  const build = path.join(dataDirs().build, folderHash(root));
  mkdirSync(build, { recursive: true });
  mirrorDirs(mainDir, build);

  const engineCmd = texStatus.engines[engine] ?? engine;
  const engineArgs = [
    ...(texStatus.distribution === 'miktex' ? ['-enable-installer'] : []),
    '-interaction=nonstopmode',
    '-halt-on-error',
    '-file-line-error',
    '-synctex=1',
    `-output-directory=${build}`,
    mainName,
  ];
  const pdfPath = path.join(build, `${stem}.pdf`);
  const logPath = path.join(build, `${stem}.log`);

  let code: number | null = null;
  let output = '';
  let log = '';
  let bibDone = false;
  let timedOut = false;

  for (let run = 1; run <= MAX_RUNS; run++) {
    const r = await runTool(engineCmd, engineArgs, mainDir, undefined, signal, deadline);
    if (signal.aborted) return cancelled();
    code = r.code;
    output = r.output;
    log = (await readText(logPath)) || r.output;
    if (code === null) {
      timedOut = true;
      break;
    }
    if (code !== 0) break;

    let ranBib = false;
    if (!bibDone) {
      bibDone = true;
      const aux = await readText(path.join(build, `${stem}.aux`));
      if (existsSync(path.join(build, `${stem}.bcf`))) {
        await runTool('biber', ['--input-directory', mainDir, stem], build, undefined, signal, deadline);
        ranBib = true;
      } else if (aux.includes('\\bibdata')) {
        const sep = `${mainDir}${path.delimiter}`;
        const env = { ...process.env, BIBINPUTS: sep, BSTINPUTS: sep };
        await runTool('bibtex', [stem], build, env, signal, deadline);
        ranBib = true;
      }
      if (signal.aborted) return cancelled();
    }
    if (!ranBib && !needsRerun(log)) break;
  }

  const pdfExists = existsSync(pdfPath);
  const ok = code === 0 && pdfExists;
  const diagnostics: Diagnostic[] = parseLog(log, mainDir, root);
  if (!ok && !diagnostics.some((d) => d.severity === 'error')) {
    const message = timedOut
      ? `Compile timed out after ${TIMEOUT_MS / 1000} s`
      : output.trim().split(/\r?\n/).slice(-1)[0] || `${engine} failed`;
    diagnostics.push({ file: null, line: null, severity: 'error', message });
  }
  return {
    ...base,
    ok,
    cancelled: false,
    pdf: ok ? new Uint8Array(await readFile(pdfPath)) : null,
    pages: ok ? pagesFromLog(log) : null,
    durationMs: Date.now() - started,
    diagnostics,
    logTail: log.slice(-4000),
  };
}
