import type { CompileResult, TexStatus } from '@shared/api';
import { baseName, formatDuration, pageBadge } from '../logic';

interface Props {
  latest: CompileResult | null;
  lastGood: CompileResult | null;
  tex: TexStatus | null;
  mainFile: string | null;
  resumeMarked: boolean;
  compiling: boolean;
}

const DIST: Record<string, string> = { miktex: 'MiKTeX', texlive: 'TeX Live', unknown: 'TeX' };

export function texLabel(tex: TexStatus | null): string {
  if (!tex) return 'Checking TeX…';
  if (!tex.found) return 'TeX not found';
  const name = DIST[tex.distribution ?? 'unknown'];
  if (!tex.version) return name;
  // The version line usually names the distribution already ("MiKTeX 26.1").
  return tex.version.toLowerCase().startsWith(name.toLowerCase()) ? tex.version : `${name} ${tex.version}`;
}

export function StatusBar({ latest, lastGood, tex, mainFile, resumeMarked, compiling }: Props) {
  const pages = (latest?.ok ? latest : lastGood)?.pages ?? null;
  const badge = pageBadge(pages, mainFile, resumeMarked);
  return (
    <div className="statusbar">
      <span>{compiling ? 'Compiling…' : latest ? (latest.ok ? 'Compiled' : latest.cancelled ? 'Cancelled' : 'Compile failed') : 'Ready'}</span>
      {latest && <span className="muted">{latest.engine}</span>}
      {latest && !latest.cancelled && <span className="muted">{formatDuration(latest.durationMs)}</span>}
      {badge !== 'none' && (
        <span className={`pill pill-${badge}`} title={badge === 'warn' ? 'A resume should fit on one page' : undefined}>
          {pages} {pages === 1 ? 'page' : 'pages'}
        </span>
      )}
      <span className="spacer" />
      <span className="muted">{mainFile ? `Main: ${baseName(mainFile)}` : 'No main file'}</span>
      <span className="muted">{texLabel(tex)}</span>
    </div>
  );
}
