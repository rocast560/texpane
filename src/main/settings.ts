import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Settings } from '../shared/api';

function defaults(): Settings {
  return {
    recentFolders: [],
    lastFolder: null,
    mainFileByFolder: {},
    engineByFolder: {},
    provider: 'claude',
    chatMode: 'edit',
    models: { claude: '', codex: '' },
    panes: { tree: 240, preview: 520, chat: 360, treeOpen: true, chatOpen: true },
    softWrap: true,
  };
}

export class SettingsStore {
  private data: Settings;

  constructor(private file: string) {
    this.data = this.load();
  }

  get(): Settings {
    return structuredClone(this.data);
  }

  update(patch: Partial<Settings>): Settings {
    const { panes, models, ...rest } = patch;
    const next: Settings = { ...this.data, ...rest };
    if (panes) next.panes = { ...this.data.panes, ...panes };
    if (models) next.models = { ...this.data.models, ...models };
    this.data = next;
    this.save();
    return this.get();
  }

  addRecent(root: string): Settings {
    const key = root.toLowerCase();
    const list = [root, ...this.data.recentFolders.filter((r) => r.toLowerCase() !== key)].slice(0, 10);
    return this.update({ recentFolders: list });
  }

  private load(): Settings {
    const d = defaults();
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
      return {
        ...d,
        ...raw,
        panes: { ...d.panes, ...(raw.panes ?? {}) },
        models: { ...d.models, ...(raw.models ?? {}) },
      };
    } catch {
      return d;
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}
