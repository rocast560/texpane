import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore } from '../../src/main/settings';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'texpane-set-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('SettingsStore', () => {
  it('returns defaults when the file is missing', () => {
    const s = new SettingsStore(path.join(dir, 's.json')).get();
    expect(s.provider).toBe('claude');
    expect(s.chatMode).toBe('edit');
    expect(s.softWrap).toBe(true);
    expect(s.models).toEqual({ claude: '', codex: '' });
    expect(s.panes).toEqual({ tree: 240, preview: 520, chat: 360, treeOpen: true, chatOpen: true });
  });

  it('returns defaults for corrupt JSON', () => {
    const f = path.join(dir, 's.json');
    fs.writeFileSync(f, '{not json');
    expect(new SettingsStore(f).get().provider).toBe('claude');
  });

  it('merges panes one level deep and persists', () => {
    const f = path.join(dir, 's.json');
    const store = new SettingsStore(f);
    const out = store.update({ panes: { tree: 300 } as any });
    expect(out.panes).toEqual({ tree: 300, preview: 520, chat: 360, treeOpen: true, chatOpen: true });
    expect(new SettingsStore(f).get().panes.tree).toBe(300);
    expect(fs.readdirSync(dir)).toEqual(['s.json']);
  });

  it('addRecent dedupes case-insensitively and caps at 10', () => {
    const store = new SettingsStore(path.join(dir, 's.json'));
    store.addRecent('C:\\a');
    store.addRecent('c:\\A');
    expect(store.get().recentFolders).toEqual(['c:\\A']);
    for (let i = 0; i < 15; i++) store.addRecent(`C:\\f${i}`);
    const r = store.get().recentFolders;
    expect(r).toHaveLength(10);
    expect(r[0]).toBe('C:\\f14');
  });
});
