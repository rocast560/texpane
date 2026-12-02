import { describe, expect, it } from 'vitest';
import { pickEngine } from '../../../src/main/tex/engine';

describe('pickEngine', () => {
  it('uses the magic comment', () => {
    expect(pickEngine('% !TEX program = xelatex\n\\documentclass{article}', 'auto')).toBe('xelatex');
    expect(pickEngine('% !TeX Program=LuaLaTeX\n', 'auto')).toBe('lualatex');
  });

  it('detects fontspec with options', () => {
    expect(pickEngine('\\documentclass{article}\n\\usepackage[no-math]{fontspec}\n', 'auto')).toBe('xelatex');
  });

  it('detects unicode-math inside a package list', () => {
    expect(pickEngine('\\usepackage{amsmath,unicode-math}\n', 'auto')).toBe('xelatex');
  });

  it('defaults to pdflatex', () => {
    expect(pickEngine('\\documentclass{article}\n\\usepackage{amsmath}\n', 'auto')).toBe('pdflatex');
  });

  it('ignores a commented-out fontspec', () => {
    expect(pickEngine('% \\usepackage{fontspec}\n\\documentclass{article}\n', 'auto')).toBe('pdflatex');
  });

  it('lets an explicit choice override the magic comment', () => {
    expect(pickEngine('% !TEX program = xelatex\n', 'lualatex')).toBe('lualatex');
  });
});
