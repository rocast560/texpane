import { describe, expect, it, vi } from 'vitest';
import { CompileService } from '../../../src/main/tex/compileService';
import type { CompileResult, TexStatus } from '../../../src/shared/api';

const status: TexStatus = { found: true, distribution: 'miktex', version: 'MiKTeX', engines: {} };
const target = { root: '/r', mainRel: 'main.tex', engine: 'pdflatex' as const };

type Res = Omit<CompileResult, 'seq'>;
const res = (over: Partial<Res> = {}): Res => ({
  ok: true,
  cancelled: false,
  pdf: new Uint8Array([1]),
  pages: 1,
  durationMs: 1,
  engine: 'pdflatex',
  mainFile: 'main.tex',
  diagnostics: [],
  logTail: '',
  ...over,
});

interface Call {
  signal: AbortSignal;
  resolve: (r: Res) => void;
}

function setup(debounceMs = 20) {
  const calls: Call[] = [];
  const compile = vi.fn(
    (o: { signal: AbortSignal }) =>
      new Promise<Res>((resolve) => {
        calls.push({ signal: o.signal, resolve });
      }),
  );
  const svc = new CompileService({
    compile: compile as never,
    getTarget: () => target,
    texStatus: async () => status,
    debounceMs,
  });
  const results: CompileResult[] = [];
  svc.on('result', (r: CompileResult) => results.push(r));
  return { svc, calls, compile, results };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('CompileService', () => {
  it('runs one compile for two requests within the debounce', async () => {
    const { svc, compile, calls } = setup(40);
    svc.request();
    await tick(10);
    svc.request();
    await tick(100);
    expect(compile).toHaveBeenCalledTimes(1);
    calls[0].resolve(res());
  });

  it('aborts the running compile when now() starts another', async () => {
    const { svc, calls } = setup();
    const first = svc.now();
    await tick(5);
    expect(calls).toHaveLength(1);
    expect(calls[0].signal.aborted).toBe(false);
    const second = svc.now();
    await tick(5);
    expect(calls[0].signal.aborted).toBe(true);
    calls[0].resolve(res({ cancelled: true, ok: false, pdf: null }));
    await tick(5);
    calls[1].resolve(res());
    await Promise.all([first, second]);
  });

  it('never runs two compiles at once (they share a build folder)', async () => {
    const { svc, calls } = setup();
    const first = svc.now();
    await tick(5);
    const second = svc.now();
    await tick(20);
    expect(calls).toHaveLength(1);
    calls[0].resolve(res({ cancelled: true, ok: false, pdf: null }));
    await tick(5);
    expect(calls).toHaveLength(2);
    calls[1].resolve(res());
    await Promise.all([first, second]);
  });

  it('runs only the newest of several calls made during a cancel', async () => {
    const { svc, calls } = setup();
    const p1 = svc.now();
    await tick(5);
    const p2 = svc.now();
    const p3 = svc.now();
    const p4 = svc.now();
    calls[0].resolve(res({ cancelled: true, ok: false, pdf: null }));
    await tick(10);
    expect(calls).toHaveLength(2);
    calls[1].resolve(res());
    await Promise.all([p1, p2, p3, p4]);
  });

  it('drops stale results', async () => {
    const { svc, calls, results } = setup();
    const first = svc.now();
    await tick(5);
    const second = svc.now();
    await tick(5);
    // run 1 ignores the abort and finishes normally: it must not publish
    calls[0].resolve(res({ pages: 1 }));
    await first;
    await tick(5);
    calls[1].resolve(res({ pages: 2 }));
    await second;
    expect(results).toHaveLength(1);
    expect(results[0].pages).toBe(2);
    expect(results[0].seq).toBe(2);
    expect(svc.latest()?.seq).toBe(2);
  });

  it('does not emit cancelled results and keeps lastGood', async () => {
    const { svc, calls, results } = setup();
    const p = svc.now();
    await tick(5);
    calls[0].resolve(res({ cancelled: true, ok: false, pdf: null }));
    await p;
    expect(results).toHaveLength(0);

    const q = svc.now();
    await tick(5);
    calls[1].resolve(res());
    await q;
    const r = svc.now();
    await tick(5);
    calls[2].resolve(res({ ok: false, pdf: null }));
    await r;
    expect(results).toHaveLength(2);
    expect(svc.lastGood()?.seq).toBe(2);
    expect(svc.latest()?.seq).toBe(3);
  });

  it('emits start with the sequence number', async () => {
    const { svc, calls } = setup();
    const starts: number[] = [];
    svc.on('start', (s: number) => starts.push(s));
    const p = svc.now();
    await tick(5);
    calls[0].resolve(res());
    await p;
    expect(starts).toEqual([1]);
  });
});
