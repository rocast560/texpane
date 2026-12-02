import { useEffect, useRef, useState } from 'react';
import type { EngineChoice } from '@shared/api';
import { baseName } from '../logic';

interface Props {
  folderName: string | null;
  recents: string[];
  engine: EngineChoice;
  compiling: boolean;
  treeOpen: boolean;
  chatOpen: boolean;
  onOpenFolder(): void;
  onOpenRecent(root: string): void;
  onNewResume(): void;
  onCompile(): void;
  onExport(): void;
  onEngine(e: EngineChoice): void;
  onToggleTree(): void;
  onToggleChat(): void;
  onSettings(): void;
}

export function Toolbar(p: Props) {
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const hasFolder = p.folderName !== null;

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  return (
    <div className="toolbar">
      <button className={`tool ${p.treeOpen ? 'on' : ''}`} onClick={p.onToggleTree} title="Files (Ctrl+B)">
        Files
      </button>
      <div className="split-btn" ref={ref}>
        <button className="tool" onClick={p.onOpenFolder} title="Open folder (Ctrl+O)">
          Open folder
        </button>
        <button className="tool narrow" onClick={() => setMenu(!menu)} title="Recent folders" disabled={p.recents.length === 0}>
          ▾
        </button>
        {menu && (
          <div className="menu menu-down">
            {p.recents.map((r) => (
              <button
                key={r}
                title={r}
                onClick={() => {
                  setMenu(false);
                  p.onOpenRecent(r);
                }}
              >
                <span>{baseName(r.replace(/\\/g, '/'))}</span>
                <span className="muted small ellipsis">{r}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button className="tool" onClick={p.onNewResume}>
        New resume
      </button>
      <span className="folder-name">{p.folderName ?? ''}</span>
      <span className="spacer" />
      <select
        className="select"
        value={p.engine}
        disabled={!hasFolder}
        onChange={(e) => p.onEngine(e.target.value as EngineChoice)}
        title="LaTeX engine"
      >
        <option value="auto">Engine: Auto</option>
        <option value="pdflatex">pdflatex</option>
        <option value="xelatex">xelatex</option>
        <option value="lualatex">lualatex</option>
      </select>
      <button className="tool" onClick={p.onExport} disabled={!hasFolder} title="Export PDF (Ctrl+E)">
        Export PDF
      </button>
      <button className="tool primary" onClick={p.onCompile} disabled={!hasFolder} title="Compile now (Ctrl+Enter)">
        {p.compiling ? 'Compiling…' : 'Compile'}
      </button>
      <button className={`tool ${p.chatOpen ? 'on' : ''}`} onClick={p.onToggleChat} title="Assistant (Ctrl+L)">
        Assistant
      </button>
      <button className="tool" onClick={p.onSettings} title="Settings">
        Settings
      </button>
    </div>
  );
}
