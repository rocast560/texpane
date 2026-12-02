// Fixture logs were captured with MiKTeX 26.1 from one-file documents, one folder each:
//   pdflatex --disable-installer -interaction=nonstopmode -halt-on-error -file-line-error main.tex
// Sources: clean (plain text), undefined (\badcommand on line 4), missing-file (\usepackage of a
// package that does not exist), overfull (a 20pt \hbox with long text), rerun (\ref before \label).
// The user name in absolute paths was replaced with "user".
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { needsRerun, pagesFromLog, parseLog } from '../../../src/main/tex/logParser';

const fixture = (name: string) => readFileSync(path.join(__dirname, '../../fixtures/tex', name), 'utf8');
const root = path.resolve('/proj');
const mainDir = root;

describe('parseLog', () => {
  it('reports an undefined control sequence once, at its line', () => {
    const d = parseLog(fixture('undefined.log'), mainDir, root);
    const errors = d.filter((x) => x.severity === 'error' && /Undefined control sequence/.test(x.message));
    expect(errors).toEqual([
      { file: 'main.tex', line: 4, severity: 'error', message: 'Undefined control sequence.' },
    ]);
  });

  it('reports a missing package file with its name', () => {
    const d = parseLog(fixture('missing-file.log'), mainDir, root);
    const e = d.find((x) => x.severity === 'error' && x.message.includes('nosuchpackagexyz.sty'));
    expect(e).toBeDefined();
    expect(e!.file).toBe('main.tex');
    expect(e!.line).toBe(3);
  });

  it('reports an overfull box as a warning', () => {
    const d = parseLog(fixture('overfull.log'), mainDir, root);
    const w = d.find((x) => x.message.startsWith('Overfull'));
    expect(w).toMatchObject({ severity: 'warning', line: 3, file: 'main.tex' });
  });

  it('finds nothing but harmless entries in a clean log', () => {
    expect(parseLog(fixture('clean.log'), mainDir, root).filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('parses file-line-error lines in subfolders and with ./ and drive prefixes', () => {
    const log = [
      '**a.tex',
      './a.tex:12: Undefined control sequence.',
      `${root.replace(/\\/g, '/')}/b.tex:5: Missing $ inserted.`,
    ].join('\n');
    const d = parseLog(log, path.join(root, 'sub'), root);
    expect(d).toContainEqual({ file: 'sub/a.tex', line: 12, severity: 'error', message: 'Undefined control sequence.' });
    expect(d).toContainEqual({ file: 'b.tex', line: 5, severity: 'error', message: 'Missing $ inserted.' });
  });

  it('parses the plain "! msg" and "l.<n>" form', () => {
    const log = '**main.tex\n! Undefined control sequence.\nl.7 \\oops\n\n';
    expect(parseLog(log, mainDir, root)).toEqual([
      { file: 'main.tex', line: 7, severity: 'error', message: 'Undefined control sequence.' },
    ]);
  });

  it('parses LaTeX and package warnings', () => {
    const log = [
      "LaTeX Warning: Reference `x' on page 1 undefined on input line 9.",
      '',
      'Package hyperref Warning: Token not allowed in a PDF string (Unicode):',
      "(hyperref)                removing `math shift' on input line 4.",
      '',
    ].join('\n');
    const d = parseLog(log, mainDir, root);
    expect(d[0]).toMatchObject({ severity: 'warning', line: 9 });
    expect(d[1]).toMatchObject({ severity: 'warning', line: 4 });
  });

  it('dedupes and caps at 200', () => {
    const lines = ['**main.tex'];
    for (let i = 1; i <= 300; i++) lines.push(`main.tex:${i}: Oops.`, `main.tex:${i}: Oops.`);
    expect(parseLog(lines.join('\n'), mainDir, root)).toHaveLength(200);
  });
});

describe('needsRerun', () => {
  it('is true only for the rerun fixture', () => {
    expect(needsRerun(fixture('rerun.log'))).toBe(true);
    for (const n of ['clean.log', 'undefined.log', 'missing-file.log', 'overfull.log']) {
      expect(needsRerun(fixture(n))).toBe(false);
    }
  });
});

describe('pagesFromLog', () => {
  it('reads the page count', () => {
    expect(pagesFromLog(fixture('clean.log'))).toBe(1);
    expect(pagesFromLog('Output written on x.pdf (12 pages, 100 bytes).')).toBe(12);
  });
  it('is null when no PDF was written', () => {
    expect(pagesFromLog(fixture('undefined.log'))).toBeNull();
  });
});
