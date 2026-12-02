import { EventEmitter } from 'node:events';
import type { CompileResult, EngineName, TexStatus } from '../../shared/api';
import type { compileTex } from './compile';

export interface CompileTarget {
  root: string;
  mainRel: string;
  engine: EngineName;
}

export interface CompileServiceDeps {
  compile: typeof compileTex;
  getTarget: () => CompileTarget | null;
  texStatus: () => Promise<TexStatus>;
  debounceMs?: number;
}

/**
 * Debounced compile queue. Events: 'start' (seq) and 'result' (CompileResult).
 * Only the newest compile may publish: an older one that finishes late is dropped.
 */
export class CompileService extends EventEmitter {
  private seq = 0;
  private lastEmitted = 0;
  private current: AbortController | null = null;
  private running: Promise<unknown> | null = null;
  private requested = 0;
  private timer: NodeJS.Timeout | null = null;
  private latestResult: CompileResult | null = null;
  private goodResult: CompileResult | null = null;

  constructor(private deps: CompileServiceDeps) {
    super();
  }

  request(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.now();
    }, this.deps.debounceMs ?? 800);
  }

  async now(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const ticket = ++this.requested;
    this.current?.abort();
    // Runs share one build folder, so wait for the cancelled run to exit first.
    if (this.running) await this.running.catch(() => {});
    // A newer call arrived while waiting; it does the compile.
    if (ticket !== this.requested) return;

    const target = this.deps.getTarget();
    if (!target) return;

    const ac = new AbortController();
    this.current = ac;
    const seq = ++this.seq;
    this.emit('start', seq);

    const started = Date.now();
    let result: Omit<CompileResult, 'seq'>;
    const run = (async () => {
      const texStatus = await this.deps.texStatus();
      return this.deps.compile({ ...target, texStatus, signal: ac.signal });
    })();
    this.running = run;
    try {
      result = await run;
    } catch (err) {
      result = {
        ok: false,
        cancelled: ac.signal.aborted,
        pdf: null,
        pages: null,
        durationMs: Date.now() - started,
        engine: target.engine,
        mainFile: target.mainRel,
        diagnostics: [{ file: null, line: null, severity: 'error', message: `Compile failed: ${String(err)}` }],
        logTail: '',
      };
    }
    if (this.current === ac) this.current = null;
    if (this.running === run) this.running = null;

    if (result.cancelled || ac.signal.aborted || seq < this.lastEmitted) return;
    this.lastEmitted = seq;
    const full: CompileResult = { seq, ...result };
    this.latestResult = full;
    if (full.ok) this.goodResult = full;
    this.emit('result', full);
  }

  lastGood(): CompileResult | null {
    return this.goodResult;
  }

  latest(): CompileResult | null {
    return this.latestResult;
  }
}
