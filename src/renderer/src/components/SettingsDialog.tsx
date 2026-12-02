import { useState } from 'react';
import type { Settings } from '@shared/api';

interface Props {
  settings: Settings;
  onSave(patch: Partial<Settings>): void;
  onClose(): void;
}

export function SettingsDialog({ settings, onSave, onClose }: Props) {
  const [claude, setClaude] = useState(settings.models.claude);
  const [codex, setCodex] = useState(settings.models.codex);
  const [wrap, setWrap] = useState(settings.softWrap);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-label="Settings"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>Settings</h2>
        <label className="field">
          <span>Claude model (blank for default)</span>
          <input value={claude} onChange={(e) => setClaude(e.target.value)} placeholder="e.g. sonnet" autoFocus />
        </label>
        <label className="field">
          <span>Codex model (blank for default)</span>
          <input value={codex} onChange={(e) => setCodex(e.target.value)} placeholder="e.g. gpt-5-codex" />
        </label>
        <label className="check">
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
          <span>Soft wrap long lines in the editor</span>
        </label>
        <div className="row end">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={() => {
              onSave({ models: { claude: claude.trim(), codex: codex.trim() }, softWrap: wrap });
              onClose();
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
