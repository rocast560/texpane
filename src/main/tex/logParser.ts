import path from 'node:path';
import type { Diagnostic } from '../../shared/api';
import { toRel } from '../paths';

const MAX = 200;
const FILE_LINE = /^(.+?\.(?:tex|sty|cls|clo|bib|ltx|def|cfg|fd|aux|bbl)):(\d+): (.*)$/i;
const WARNING = /^(?:LaTeX(?: Font)? Warning|Package \S+ Warning|Class \S+ Warning): /;
const OVERFULL = /^Overfull \\[hv]box .*? at lines? (\d+)/;

/**
 * Turns a TeX log into diagnostics. `mainDir` is the engine's working folder
 * (file names in the log are relative to it) and `root` the open folder.
 */
export function parseLog(log: string, mainDir: string, root: string): Diagnostic[] {
  const lines = log.split(/\r?\n/);
  const out: Diagnostic[] = [];
  const seen = new Set<string>();

  // `**main.tex` is the command line the engine saw; it names the main file.
  const cmd = lines.find((l) => l.startsWith('**'))?.slice(2).trim();
  const mainRel = cmd ? relFile(cmd, mainDir, root).file : null;

  const add = (d: Diagnostic) => {
    const key = `${d.file}|${d.line}|${d.severity}|${d.message}`;
    if (seen.has(key) || out.length >= MAX) return;
    seen.add(key);
    out.push(d);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fl = FILE_LINE.exec(line);
    if (fl) {
      const msg = fl[3].trim();
      // Follow-up lines of an error that is already reported.
      if (/^(Emergency stop\.|==> Fatal error)/.test(msg) || msg === '') continue;
      const { file, prefix } = relFile(fl[1], mainDir, root);
      add({ file, line: file ? Number(fl[2]) : null, severity: 'error', message: prefix + msg });
      continue;
    }

    if (line.startsWith('! ')) {
      const msg = line.slice(2).trim();
      let n: number | null = null;
      for (let j = i + 1; j < Math.min(lines.length, i + 25); j++) {
        const m = /^l\.(\d+)/.exec(lines[j]);
        if (m) {
          n = Number(m[1]);
          break;
        }
      }
      if (msg && !/^Emergency stop/.test(msg)) {
        add({ file: n !== null ? mainRel : null, line: n, severity: 'error', message: msg });
      }
      continue;
    }

    if (WARNING.test(line)) {
      // Warnings wrap over several lines until a blank one.
      let text = line;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '' && j < i + 8) {
        text += ' ' + lines[j].replace(/^\(\S+\)\s*/, '').trim();
        j++;
      }
      const m = /^(.*?) on input line (\d+)\.?\s*$/.exec(text);
      const message = (m ? m[1] : text).replace(/\s+/g, ' ').trim();
      const n = m ? Number(m[2]) : null;
      add({ file: n !== null ? mainRel : null, line: n, severity: 'warning', message });
      i = j - 1;
      continue;
    }

    const ov = OVERFULL.exec(line);
    if (ov) {
      add({
        file: mainRel,
        line: Number(ov[1]),
        severity: 'warning',
        message: line.replace(/\s+/g, ' ').trim(),
      });
    }
  }
  return out;
}

/** Maps a path from the log to a path inside the folder; null when it lies outside. */
function relFile(raw: string, mainDir: string, root: string): { file: string | null; prefix: string } {
  const abs = path.resolve(mainDir, raw.replace(/\//g, path.sep));
  const rel = toRel(root, abs);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { file: null, prefix: `(${path.basename(abs)}) ` };
  }
  return { file: rel, prefix: '' };
}

export function needsRerun(log: string): boolean {
  return /Rerun to get|Label\(s\) may have changed|Rerun LaTeX/.test(log);
}

export function pagesFromLog(log: string): number | null {
  // A long output path makes the engine wrap this line at 79 columns.
  const at = log.lastIndexOf('Output written on ');
  if (at < 0) return null;
  const text = log.slice(at, at + 600).replace(/\r?\n/g, '');
  const m = /Output written on .* \((\d+) pages?/.exec(text);
  return m ? Number(m[1]) : null;
}
