import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileTex } from '../../../src/main/tex/compile';
import { detectTex } from '../../../src/main/tex/detect';
import type { TexStatus } from '../../../src/shared/api';

const hasTex = spawnSync('where.exe', ['pdflatex']).status === 0;
const fixtures = path.join(__dirname, '../../fixtures/tex');

describe.skipIf(!hasTex)('compileTex', () => {
  let tmp: string;
  let status: TexStatus;
  const prevEnv = process.env.TEXPANE_DATA_DIR;

  beforeAll(async () => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'texpane-compile-'));
    process.env.TEXPANE_DATA_DIR = path.join(tmp, 'data');
    status = await detectTex();
  });
  afterAll(() => {
    if (prevEnv === undefined) delete process.env.TEXPANE_DATA_DIR;
    else process.env.TEXPANE_DATA_DIR = prevEnv;
    rmSync(tmp, { recursive: true, force: true });
  });

  const run = (root: string, mainRel = 'main.tex') =>
    compileTex({ root, mainRel, engine: 'pdflatex', texStatus: status, signal: new AbortController().signal });

  it('compiles the ok fixture', async () => {
    const r = await run(path.join(fixtures, 'ok'));
    expect(r.ok).toBe(true);
    expect(r.pages).toBe(1);
    expect(Buffer.from(r.pdf!).subarray(0, 4).toString()).toBe('%PDF');
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    console.log(`ok fixture compiled in ${r.durationMs} ms`);
  }, 90_000);

  it('reports the broken line', async () => {
    const r = await run(path.join(fixtures, 'broken'));
    expect(r.ok).toBe(false);
    expect(r.pdf).toBeNull();
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ file: 'main.tex', line: 4, severity: 'error' }),
    );
  }, 90_000);

  it('compiles in a folder with spaces and accents', async () => {
    const dir = path.join(tmp, 'My Résumé');
    mkdirSync(dir, { recursive: true });
    cpSync(path.join(fixtures, 'ok'), dir, { recursive: true });
    const r = await run(dir);
    expect(r.ok).toBe(true);
    expect(readdirSync(dir).filter((f) => /\.(aux|log|pdf|synctex)/.test(f))).toEqual([]);
  }, 90_000);

  it('handles a main file in a subfolder with an included file', async () => {
    const dir = path.join(tmp, 'proj');
    mkdirSync(path.join(dir, 'doc', 'parts'), { recursive: true });
    cpSync(path.join(fixtures, 'ok', 'main.tex'), path.join(dir, 'doc', 'main.tex'));
    const r = await run(dir, 'doc/main.tex');
    expect(r.ok).toBe(true);
    expect(existsSync(path.join(dir, 'doc', 'main.aux'))).toBe(false);
  }, 90_000);

  it('returns cancelled when aborted', async () => {
    const ac = new AbortController();
    const p = compileTex({
      root: path.join(fixtures, 'ok'),
      mainRel: 'main.tex',
      engine: 'pdflatex',
      texStatus: status,
      signal: ac.signal,
    });
    ac.abort();
    const r = await p;
    expect(r).toMatchObject({ cancelled: true, ok: false, pdf: null });
  }, 30_000);
});
