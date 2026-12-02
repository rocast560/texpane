import { spawn, type ChildProcess } from 'node:child_process';

const isWin = process.platform === 'win32';

/**
 * Starts a command-line tool with piped stdio. Windows `.cmd`/`.bat` shims
 * (npm installs) need a shell; callers only ever pass fixed tokens as
 * arguments, never user text, so that is safe.
 */
export function spawnCli(
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv },
): ChildProcess {
  const needsShell = isWin && /\.(cmd|bat)$/i.test(cmd);
  return spawn(needsShell ? `"${cmd}"` : cmd, args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    shell: needsShell,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Kills a process and its children. Never throws. */
export function killTree(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve();
  return new Promise((resolve) => {
    if (isWin) {
      const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      k.on('error', () => resolve());
      k.on('exit', () => resolve());
    } else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
      resolve();
    }
  });
}

/** Runs a command to completion and captures its output. */
export function runCapture(
  cmd: string,
  args: string[],
  timeoutMs: number,
  opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnCli(cmd, args, { cwd: opts.cwd ?? process.cwd(), env: opts.env });
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      void killTree(child.pid);
      finish(null);
    }, timeoutMs);
    child.stdin?.end();
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (err) => {
      stderr += String(err);
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
}
