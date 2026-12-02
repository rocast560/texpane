import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { TEMPLATES, listTemplates, templateBody } from '../../src/main/templates';
import { runCapture } from '../../src/main/proc';

const hasTex = (() => {
  try {
    return spawnSync('pdflatex', ['--version'], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
})();

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('templates', () => {
  it('has the planned ids and default file names', () => {
    expect(listTemplates().map((t) => [t.id, t.defaultFileName])).toEqual([
      ['classic', 'resume.tex'],
      ['modern', 'resume.tex'],
      ['compact', 'resume.tex'],
      ['cover-letter', 'cover-letter.tex'],
    ]);
    expect(listTemplates()[0]).not.toHaveProperty('body');
  });

  it('every body has a documentclass', () => {
    for (const t of TEMPLATES) expect(t.body).toContain('\\documentclass');
  });

  it('resumes are marked on line 2', () => {
    for (const id of ['classic', 'modern', 'compact']) {
      expect(templateBody(id).split(/\r?\n/)[1]).toBe('% texpane: resume');
    }
  });

  it('throws on unknown id', () => {
    expect(() => templateBody('nope')).toThrow();
  });
});

describe.skipIf(!hasTex)('templates compile', () => {
  for (const t of TEMPLATES) {
    it(`${t.id} compiles to one page`, async () => {
      const tmp = mkdtempSync(join(tmpdir(), `texpane-tpl-${t.id}-`));
      dirs.push(tmp);
      writeFileSync(join(tmp, 'main.tex'), t.body, 'utf8');
      const r = await runCapture(
        'pdflatex',
        ['-enable-installer', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', 'main.tex'],
        120000,
        { cwd: tmp },
      );
      expect(r.code).toBe(0);
      expect(existsSync(join(tmp, 'main.pdf'))).toBe(true);
      const log = existsSync(join(tmp, 'main.log')) ? readFileSync(join(tmp, 'main.log'), 'utf8') : r.stdout;
      const m = /Output written on main\.pdf \((\d+) page/.exec(r.stdout + log);
      expect(m && Number(m[1])).toBe(1);
      if (process.env.TPL_KEEP) writeFileSync(join(tmpdir(), `tpl-${t.id}.pdf`), readFileSync(join(tmp, 'main.pdf')));
    }, 150000);
  }
});
