import { useCallback, useEffect, useRef, useState } from 'react';
import type { FolderInfo, TreeEntry } from '@shared/api';
import { baseName, joinPath, parentOf } from '../logic';

interface Props {
  folder: FolderInfo;
  openFile: string | null;
  dirty: Set<string>;
  flush(): Promise<void>;
  onOpen(path: string): void;
  onFolder(info: FolderInfo): void;
  /** to === null means the path was moved to the Recycle Bin. */
  onPathChanged(from: string, to: string | null): void;
  onError(msg: string): void;
}

type Editing = { kind: 'new-file' | 'new-dir'; parent: string } | { kind: 'rename'; path: string; isDir: boolean };
type Menu = { x: number; y: number; entry: TreeEntry | null; confirmDelete: boolean };

const sortEntries = (list: TreeEntry[]) =>
  [...list].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));

export function FileTree({ folder, openFile, dirty, flush, onOpen, onFolder, onPathChanged, onError }: Props) {
  const [dirs, setDirs] = useState<Record<string, TreeEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['']));
  const [editing, setEditing] = useState<Editing | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const loaded = useRef<Set<string>>(new Set());
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  const load = useCallback(async (rel: string) => {
    try {
      const list = await window.texpane.listDir(rel);
      loaded.current.add(rel);
      setDirs((d) => ({ ...d, [rel]: sortEntries(list) }));
    } catch {
      /* folder vanished; the watcher will tell the parent */
      setDirs((d) => {
        const n = { ...d };
        delete n[rel];
        return n;
      });
    }
  }, []);

  useEffect(() => {
    loaded.current = new Set();
    setDirs({});
    setExpanded(new Set(['']));
    setEditing(null);
    void load('');
  }, [folder.root, load]);

  // Refresh the parent of whatever changed, when it is on screen.
  useEffect(() => {
    let t: number | undefined;
    const pending = new Set<string>();
    const off = window.texpane.onFsChange((e) => {
      const parents = [parentOf(e.path)];
      if (e.kind === 'addDir' || e.kind === 'unlinkDir') parents.push(e.path);
      for (const p of parents) if (loaded.current.has(p) && (p === '' || expandedRef.current.has(p))) pending.add(p);
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        for (const p of pending) void load(p);
        pending.clear();
      }, 150);
    });
    return () => {
      off();
      window.clearTimeout(t);
    };
  }, [load]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const toggle = (path: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else {
        n.add(path);
        if (!loaded.current.has(path)) void load(path);
      }
      return n;
    });
  };

  const expandTo = (path: string) => {
    setExpanded((s) => new Set(s).add(path));
    if (!loaded.current.has(path)) void load(path);
  };

  const startNew = (kind: 'new-file' | 'new-dir', parent: string) => {
    if (parent) expandTo(parent);
    setEditing({ kind, parent });
    setMenu(null);
  };

  const commit = async (value: string) => {
    const ed = editing;
    setEditing(null);
    const name = value.trim();
    if (!ed || !name) return;
    if (/[\\/:*?"<>|]/.test(name)) return onError(`"${name}" isn't a valid name`);
    try {
      if (ed.kind === 'rename') {
        const to = joinPath(parentOf(ed.path), name);
        if (to === ed.path) return;
        await flush();
        await window.texpane.rename(ed.path, to);
        onPathChanged(ed.path, to);
        await load(parentOf(ed.path));
      } else {
        const rel = joinPath(ed.parent, name);
        if (ed.kind === 'new-file') {
          await window.texpane.createFile(rel, '');
          await load(ed.parent);
          onOpen(rel);
        } else {
          await window.texpane.createDir(rel);
          await load(ed.parent);
          expandTo(rel);
        }
      }
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const doDelete = async (entry: TreeEntry) => {
    setMenu(null);
    try {
      await flush();
      await window.texpane.trash(entry.path);
      onPathChanged(entry.path, null);
      await load(parentOf(entry.path));
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const setMain = async (entry: TreeEntry) => {
    setMenu(null);
    try {
      onFolder(await window.texpane.setMainFile(entry.path));
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const renderInput = (initial: string, depth: number, kind: 'file' | 'dir') => (
    <div className="tree-row" style={{ paddingLeft: 10 + depth * 14 }}>
      <span className={`tree-icon ${kind}`} />
      <input
        className="tree-input"
        autoFocus
        defaultValue={initial}
        onFocus={(e) => {
          const dot = initial.lastIndexOf('.');
          e.currentTarget.setSelectionRange(0, dot > 0 ? dot : initial.length);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit(e.currentTarget.value);
          if (e.key === 'Escape') setEditing(null);
          e.stopPropagation();
        }}
        onBlur={() => setEditing(null)}
      />
    </div>
  );

  const renderDir = (rel: string, depth: number): React.ReactNode => {
    const list = dirs[rel] ?? [];
    const rows: React.ReactNode[] = [];
    if (editing && editing.kind !== 'rename' && editing.parent === rel) {
      rows.push(<div key="__new">{renderInput('', depth, editing.kind === 'new-dir' ? 'dir' : 'file')}</div>);
    }
    for (const entry of list) {
      const isDir = entry.kind === 'dir';
      const open = isDir && expanded.has(entry.path);
      const renaming = editing?.kind === 'rename' && editing.path === entry.path;
      rows.push(
        <div key={entry.path}>
          {renaming ? (
            renderInput(entry.name, depth, entry.kind)
          ) : (
            <div
              className={`tree-row ${openFile === entry.path ? 'active' : ''}`}
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => (isDir ? toggle(entry.path) : onOpen(entry.path))}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenu({ x: e.clientX, y: e.clientY, entry, confirmDelete: false });
              }}
              title={entry.path}
            >
              <span className={`tree-caret ${isDir ? (open ? 'open' : 'closed') : ''}`} />
              <span className={`tree-icon ${entry.kind}`} />
              <span className="tree-name">{entry.name}</span>
              {folder.mainFile === entry.path && <span className="main-dot" title="Main file" />}
              {dirty.has(entry.path) && <span className="dirty-dot" title="Unsaved changes" />}
            </div>
          )}
          {open && renderDir(entry.path, depth + 1)}
        </div>,
      );
    }
    return rows;
  };

  const menuTarget = menu?.entry ?? null;
  const newParent = menuTarget ? (menuTarget.kind === 'dir' ? menuTarget.path : parentOf(menuTarget.path)) : '';

  return (
    <div
      className="file-tree"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, entry: null, confirmDelete: false });
      }}
    >
      <div className="pane-header">
        <span className="pane-title" title={folder.root}>
          {folder.name}
        </span>
        <span className="spacer" />
        <button className="mini" title="New file" onClick={() => startNew('new-file', '')}>
          +
        </button>
      </div>
      <div className="tree-body">{renderDir('', 0)}</div>
      {menu && (
        <div
          className="menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 210) }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {menu.confirmDelete && menuTarget ? (
            <div className="menu-confirm">
              <div>Move {baseName(menuTarget.path)} to the Recycle Bin?</div>
              <div className="row">
                <button className="btn danger" onClick={() => void doDelete(menuTarget)}>
                  Delete
                </button>
                <button className="btn" onClick={() => setMenu(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <button onClick={() => startNew('new-file', newParent)}>New file</button>
              <button onClick={() => startNew('new-dir', newParent)}>New folder</button>
              {menuTarget && (
                <>
                  <div className="menu-sep" />
                  <button
                    onClick={() => {
                      setEditing({ kind: 'rename', path: menuTarget.path, isDir: menuTarget.kind === 'dir' });
                      setMenu(null);
                    }}
                  >
                    Rename
                  </button>
                  <button onClick={() => setMenu({ ...menu, confirmDelete: true })}>Delete</button>
                  {menuTarget.kind === 'file' && /\.tex$/i.test(menuTarget.name) && (
                    <button onClick={() => void setMain(menuTarget)}>Set as main</button>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
