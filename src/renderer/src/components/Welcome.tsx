import type { TexStatus } from '@shared/api';
import { baseName } from '../logic';
import { texLabel } from './StatusBar';

interface Props {
  recents: string[];
  tex: TexStatus | null;
  onOpenFolder(): void;
  onOpenRecent(root: string): void;
  onNewResume(): void;
}

export function Welcome({ recents, tex, onOpenFolder, onOpenRecent, onNewResume }: Props) {
  const open = (url: string) => void window.texpane.openExternal(url);
  return (
    <div className="welcome">
      <div className="welcome-card">
        <h1>TexPane</h1>
        <p className="muted">Write LaTeX with a live PDF preview and an assistant beside it.</p>
        <div className="row">
          <button className="btn primary" onClick={onOpenFolder}>
            Open folder
          </button>
          <button className="btn" onClick={onNewResume}>
            New resume
          </button>
        </div>
        {recents.length > 0 && (
          <div className="recent">
            <h2>Recent</h2>
            {recents.map((r) => (
              <button key={r} className="recent-item" onClick={() => onOpenRecent(r)} title={r}>
                <span>{baseName(r.replace(/\\/g, '/'))}</span>
                <span className="muted small ellipsis">{r}</span>
              </button>
            ))}
          </div>
        )}
        <div className={`tex-line ${tex && !tex.found ? 'missing' : ''}`}>
          {tex?.found ? (
            <span className="muted">{texLabel(tex)}</span>
          ) : tex ? (
            <span>
              No TeX distribution found. Install{' '}
              <button className="link" onClick={() => open('https://miktex.org/download')}>
                MiKTeX
              </button>{' '}
              or{' '}
              <button className="link" onClick={() => open('https://tug.org/texlive/')}>
                TeX Live
              </button>{' '}
              to compile documents.
            </span>
          ) : (
            <span className="muted">Checking for TeX…</span>
          )}
        </div>
      </div>
    </div>
  );
}
