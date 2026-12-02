import { useState } from 'react';
import type { Diagnostic } from '@shared/api';

interface Props {
  diagnostics: Diagnostic[];
  onPick(d: Diagnostic): void;
}

export function ProblemsList({ diagnostics, onPick }: Props) {
  const [open, setOpen] = useState(true);
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;
  return (
    <div className="problems">
      <button className="problems-head" onClick={() => setOpen(!open)}>
        <span className={`tree-caret ${open ? 'open' : 'closed'}`} />
        <span>Problems</span>
        {errors > 0 && <span className="count err">{errors}</span>}
        {warnings > 0 && <span className="count warn">{warnings}</span>}
        {diagnostics.length === 0 && <span className="muted small">None</span>}
      </button>
      {open && diagnostics.length > 0 && (
        <div className="problems-body">
          {diagnostics.map((d, i) => (
            <button key={i} className="problem" onClick={() => onPick(d)} disabled={!d.file}>
              <span className={`sev ${d.severity}`} />
              <span className="problem-msg">{d.message}</span>
              <span className="muted small">{d.file ? `${d.file}${d.line ? `:${d.line}` : ''}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
