import { describe, expect, it } from 'vitest';
import type { ChatRequest, CompileResult, Diagnostic } from '../../../src/shared/api';
import { QUICK_ACTIONS, buildPrompt } from '../../../src/main/agents/prompt';

const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  provider: 'claude',
  mode: 'edit',
  message: 'Fix the compile errors',
  openFile: 'sub/a.tex',
  cursorLine: 7,
  selection: null,
  ...over,
});

const diag = (n: number): Diagnostic => ({ file: 'a.tex', line: n, severity: 'error', message: `bad ${n}` });

const compile = (diagnostics: Diagnostic[]): CompileResult => ({
  seq: 1, ok: false, cancelled: false, pdf: null, pages: 2, durationMs: 10,
  engine: 'pdflatex', mainFile: 'resume.tex', diagnostics, logTail: '',
});

describe('buildPrompt', () => {
  it('includes folder, files, errors capped at 10, and ends with the request', () => {
    const p = buildPrompt({
      root: 'C:\\Users\\x\\My Résumé',
      mainFile: 'resume.tex',
      req: req(),
      compile: compile(Array.from({ length: 12 }, (_, i) => diag(i + 1))),
    });
    expect(p).toContain('C:\\Users\\x\\My Résumé');
    expect(p).toContain('Main file: resume.tex. Open file: sub/a.tex, cursor at line 7.');
    expect(p).toContain('Latest compile: failed, 2 page(s).');
    expect(p).toContain('Errors:');
    expect(p).toContain('a.tex:10: bad 10');
    expect(p).not.toContain('bad 11');
    expect(p).not.toContain('Do not change any files');
    expect(p.endsWith('User request: Fix the compile errors')).toBe(true);
  });

  it('adds the ask sentence only in ask mode', () => {
    const p = buildPrompt({ root: 'r', mainFile: null, req: req({ mode: 'ask' }), compile: null });
    expect(p).toContain('Do not change any files; answer only.');
    expect(p).toContain('Latest compile: none yet.');
  });

  it('includes a selection capped at 4000 chars', () => {
    const p = buildPrompt({
      root: 'r',
      mainFile: 'm.tex',
      req: req({ selection: { fromLine: 2, toLine: 4, text: 'y'.repeat(5000) } }),
      compile: null,
    });
    expect(p).toContain('Selected text (lines 2-4): ' + 'y'.repeat(4000) + '\n');
    expect(p).not.toContain('y'.repeat(4001));
  });
});

describe('QUICK_ACTIONS', () => {
  it('has the four actions', () => {
    expect(QUICK_ACTIONS.map((a) => a.label)).toEqual(['Fix errors', 'Fit to one page', 'Tighten bullets', 'Proofread']);
  });
});
