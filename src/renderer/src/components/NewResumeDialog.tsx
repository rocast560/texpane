import { useEffect, useState } from 'react';
import type { FolderInfo, TemplateInfo } from '@shared/api';

interface Props {
  folder: FolderInfo | null;
  /** Called when the dialog picks a different folder; the app opens it. */
  onFolder(info: FolderInfo): void;
  onCreated(info: FolderInfo, rel: string): void;
  onClose(): void;
}

export function NewResumeDialog({ folder, onFolder, onCreated, onClose }: Props) {
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [templateId, setTemplateId] = useState<string>('');
  const [target, setTarget] = useState<FolderInfo | null>(folder);
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [existing, setExisting] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    window.texpane
      .listTemplates()
      .then((list) => {
        setTemplates(list);
        if (list[0]) setTemplateId(list[0].id);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    if (!target) return;
    window.texpane
      .listDir('')
      .then((l) => setExisting(l.map((e) => e.name.toLowerCase())))
      .catch(() => setExisting([]));
  }, [target]);

  const template = templates.find((t) => t.id === templateId);
  useEffect(() => {
    if (template && !touched) setName(template.defaultFileName);
  }, [template, touched]);

  const finalName = (() => {
    const n = name.trim();
    return n && !/\.tex$/i.test(n) ? `${n}.tex` : n;
  })();
  const invalid = /[\\/:*?"<>|]/.test(finalName);
  const taken = existing.includes(finalName.toLowerCase());
  const problem = !finalName
    ? 'Enter a file name'
    : invalid
      ? "File names can't contain \\ / : * ? \" < > |"
      : taken
        ? `${finalName} already exists in this folder`
        : null;

  const choose = async () => {
    try {
      const info = await window.texpane.openFolderDialog();
      if (info) {
        setTarget(info);
        onFolder(info);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const create = async () => {
    if (!target || !template || problem) return;
    setBusy(true);
    try {
      await window.texpane.createFromTemplate(template.id, finalName);
      const info = await window.texpane.setMainFile(finalName);
      onCreated(info, finalName);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="modal wide"
        role="dialog"
        aria-label="New resume"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>New resume</h2>
        <div className="templates">
          {templates.map((t) => (
            <button key={t.id} className={`template ${t.id === templateId ? 'on' : ''}`} onClick={() => setTemplateId(t.id)}>
              <strong>{t.name}</strong>
              <span className="muted small">{t.description}</span>
            </button>
          ))}
        </div>
        <div className="field">
          <span>Folder</span>
          <div className="row">
            <div className="path-box" title={target?.root}>
              {target ? target.root : 'No folder chosen'}
            </div>
            <button className="btn" onClick={() => void choose()}>
              Choose folder…
            </button>
          </div>
        </div>
        <label className="field">
          <span>File name</span>
          <input
            value={name}
            onChange={(e) => {
              setTouched(true);
              setName(e.target.value);
            }}
            onKeyDown={(e) => e.key === 'Enter' && void create()}
          />
        </label>
        {target && problem && <div className="error-line">{problem}</div>}
        {error && <div className="error-line">{error}</div>}
        <div className="row end">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!target || !template || !!problem || busy} onClick={() => void create()}>
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
