import type { EngineChoice, EngineName } from '../../shared/api';

const NAMES: EngineName[] = ['pdflatex', 'xelatex', 'lualatex'];

/** Magic comment first, then packages that need a Unicode engine, else pdflatex. */
export function pickEngine(source: string, choice: EngineChoice): EngineName {
  if (choice !== 'auto') return choice;

  const lines = source.split(/\r?\n/);
  for (const line of lines.slice(0, 20)) {
    const m = /^\s*%\s*!TEX\s+program\s*=\s*(\w+)/i.exec(line);
    const name = m?.[1].toLowerCase() as EngineName | undefined;
    if (name && NAMES.includes(name)) return name;
  }

  // Drop comments so a commented-out \usepackage does not count.
  const body = lines.map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
  const re = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const pkgs = m[1].split(',').map((p) => p.trim());
    if (pkgs.includes('fontspec') || pkgs.includes('unicode-math')) return 'xelatex';
  }
  return 'pdflatex';
}
