import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Annotation, type EditorState as CmState } from '@codemirror/state';
import type { ChatContext, Diagnostic } from '@shared/api';
import {
  EditorState,
  EditorView,
  applyDiagnostics,
  baseExtensions,
  readOnlyCompartment,
  readOnlyExtension,
  wrapCompartment,
  wrapExtension,
} from '../editor/latex';
import { baseName, conflictAction } from '../logic';

export interface EditorHandle {
  /** Saves the buffer if it has unsaved changes and waits for pending writes. */
  flush(): Promise<void>;
  getContext(): ChatContext;
  /** Re-reads these files from disk (open buffer is replaced; cached ones are dropped). */
  reloadFromDisk(paths: string[]): Promise<void>;
  /** Drops cached state for a path (and everything below it). */
  forget(path: string): void;
  /** Moves cached state after a rename. */
  renamed(from: string, to: string): void;
}

interface Entry {
  state: CmState | null; // null while it is the live state in the view
  saved: string;
  dirty: boolean;
}

interface Props {
  file: string | null;
  placeholder: string | null;
  readOnly: boolean;
  softWrap: boolean;
  diagnostics: Diagnostic[];
  goto: { path: string; line: number; id: number } | null;
  onDirtyChange(path: string, dirty: boolean): void;
  onNotice(msg: string): void;
}

const external = Annotation.define<boolean>();

export const EditorPane = forwardRef<EditorHandle, Props>(function EditorPane(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const entries = useRef(new Map<string, Entry>());
  const current = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const loadToken = useRef(0);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [conflict, setConflict] = useState<null | 'changed' | 'deleted'>(null);
  const [loaded, setLoaded] = useState(0);

  const markDirty = useCallback((path: string, dirty: boolean) => {
    const e = entries.current.get(path);
    if (e) e.dirty = dirty;
    propsRef.current.onDirtyChange(path, dirty);
  }, []);

  const liveText = (): string => view.current?.state.doc.toString() ?? '';

  const save = useCallback(
    (path: string): Promise<void> => {
      const run = async () => {
        const e = entries.current.get(path);
        if (!e || !e.dirty) return;
        const isLive = current.current === path && view.current;
        const text = isLive ? liveText() : (e.state?.doc.toString() ?? e.saved);
        try {
          await window.texpane.writeFile(path, text);
          e.saved = text;
          const now = current.current === path ? liveText() : (e.state?.doc.toString() ?? text);
          if (now === text) markDirty(path, false);
        } catch (err) {
          propsRef.current.onNotice(`Couldn't save ${baseName(path)}: ${(err as Error).message}`);
        }
      };
      chain.current = chain.current.then(run, run);
      return chain.current;
    },
    [markDirty],
  );

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const flush = useCallback(async () => {
    clearTimer();
    const p = current.current;
    if (p) await save(p);
    await chain.current;
  }, [save]);

  /** Replaces the live document with disk text, touching only the changed middle. */
  const replaceLive = (text: string) => {
    const v = view.current;
    if (!v) return;
    const old = v.state.doc.toString();
    let a = 0;
    const max = Math.min(old.length, text.length);
    while (a < max && old.charCodeAt(a) === text.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && old.charCodeAt(old.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
    v.dispatch({
      changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) },
      annotations: [external.of(true)],
    });
  };

  const makeState = (text: string): CmState => {
    const p = propsRef.current;
    return EditorState.create({
      doc: text,
      extensions: baseExtensions(
        p.softWrap,
        p.readOnly,
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || u.transactions.every((t) => t.annotation(external))) return;
          const cur = current.current;
          if (!cur) return;
          markDirty(cur, true);
          clearTimer();
          timer.current = window.setTimeout(() => void save(cur), 500);
        }),
      ),
    });
  };

  // Create the view once.
  useEffect(() => {
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: '' }) });
    view.current = v;
    const onBlur = () => void flush();
    const onUnload = () => {
      const p = current.current;
      const e = p ? entries.current.get(p) : undefined;
      if (p && e?.dirty) void window.texpane.writeFile(p, liveText());
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onUnload);
      v.destroy();
      view.current = null;
    };
  }, [flush]);

  // Switch file.
  useEffect(() => {
    const token = ++loadToken.current;
    const path = props.file;
    void (async () => {
      const v = view.current;
      if (!v) return;
      const prev = current.current;
      if (prev === path) return;
      if (prev) {
        const pe = entries.current.get(prev);
        clearTimer();
        if (pe) {
          pe.state = v.state;
          if (pe.dirty) await save(prev);
        }
      }
      if (token !== loadToken.current) return;
      current.current = null;
      setConflict(null);
      if (!path) {
        v.setState(EditorState.create({ doc: '' }));
        setLoaded((n) => n + 1);
        return;
      }
      let text: string;
      try {
        text = await window.texpane.readFile(path);
      } catch (err) {
        propsRef.current.onNotice(`Couldn't open ${baseName(path)}: ${(err as Error).message}`);
        return;
      }
      if (token !== loadToken.current) return;
      let e = entries.current.get(path);
      if (e && (e.dirty || e.saved === text) && e.state) {
        // Cached state is still authoritative: keeps its undo history.
      } else {
        e = { state: makeState(text), saved: text, dirty: false };
        entries.current.set(path, e);
      }
      v.setState(e.state!);
      e.state = null;
      current.current = path;
      setLoaded((n) => n + 1);
    })();
  }, [props.file, save]);

  // Read-only and wrapping follow props.
  useEffect(() => {
    view.current?.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension(props.readOnly)) });
  }, [props.readOnly, loaded]);
  useEffect(() => {
    view.current?.dispatch({ effects: wrapCompartment.reconfigure(wrapExtension(props.softWrap)) });
  }, [props.softWrap, loaded]);

  // Diagnostics for the open file.
  useEffect(() => {
    const v = view.current;
    if (!v || !current.current) return;
    applyDiagnostics(v, props.diagnostics);
  }, [props.diagnostics, loaded]);

  // Jump to a line (from the problems list).
  useEffect(() => {
    const g = props.goto;
    const v = view.current;
    if (!g || !v || current.current !== g.path) return;
    const line = v.state.doc.line(Math.min(Math.max(g.line, 1), v.state.doc.lines));
    v.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    v.focus();
  }, [props.goto, loaded]);

  // Changes made outside the app.
  useEffect(() => {
    return window.texpane.onFsChange((e) => {
      void (async () => {
        const path = e.path;
        if (e.kind === 'unlink') {
          if (path === current.current) setConflict('deleted');
          else entries.current.delete(path);
          return;
        }
        if (e.kind !== 'change' && e.kind !== 'add') return;
        const entry = entries.current.get(path);
        if (!entry) return;
        let disk: string;
        try {
          disk = await window.texpane.readFile(path);
        } catch {
          return;
        }
        if (path !== current.current) {
          if (!entry.dirty && disk !== entry.saved) entries.current.delete(path);
          return;
        }
        if (disk === entry.saved) return; // echo of our own write
        const action = conflictAction(entry.dirty, disk, liveText());
        if (action === 'reload') {
          replaceLive(disk);
          entry.saved = disk;
          markDirty(path, false);
          setConflict(null);
        } else if (action === 'ask') setConflict('changed');
        else {
          entry.saved = disk;
          markDirty(path, false);
        }
      })();
    });
  }, [markDirty]);

  useImperativeHandle(
    ref,
    () => ({
      flush,
      getContext(): ChatContext {
        const v = view.current;
        if (!v || !current.current) return { openFile: null, cursorLine: null, selection: null };
        const sel = v.state.selection.main;
        const doc = v.state.doc;
        return {
          openFile: current.current,
          cursorLine: doc.lineAt(sel.head).number,
          selection: sel.empty
            ? null
            : {
                fromLine: doc.lineAt(sel.from).number,
                toLine: doc.lineAt(sel.to).number,
                text: doc.sliceString(sel.from, sel.to),
              },
        };
      },
      async reloadFromDisk(paths) {
        for (const p of paths) {
          if (p !== current.current) {
            entries.current.delete(p);
            continue;
          }
          try {
            const disk = await window.texpane.readFile(p);
            const entry = entries.current.get(p);
            if (!entry) continue;
            if (entry.dirty && disk !== liveText()) {
              setConflict('changed');
              continue;
            }
            if (disk !== liveText()) replaceLive(disk);
            entry.saved = disk;
            markDirty(p, false);
          } catch {
            /* file may have been removed */
          }
        }
      },
      forget(path) {
        for (const k of [...entries.current.keys()]) {
          if (k === path || k.startsWith(`${path}/`)) entries.current.delete(k);
        }
        if (current.current && (current.current === path || current.current.startsWith(`${path}/`))) {
          current.current = null;
        }
      },
      renamed(from, to) {
        for (const [k, e] of [...entries.current]) {
          if (k === from || k.startsWith(`${from}/`)) {
            entries.current.delete(k);
            if (current.current === k) {
              e.state = null;
              current.current = to + k.slice(from.length);
            }
            entries.current.set(to + k.slice(from.length), e);
          }
        }
      },
    }),
    [flush, markDirty],
  );

  const reloadFromBar = async () => {
    const p = current.current;
    if (!p) return;
    try {
      const disk = await window.texpane.readFile(p);
      replaceLive(disk);
      const e = entries.current.get(p);
      if (e) e.saved = disk;
      markDirty(p, false);
    } catch (err) {
      props.onNotice(`Couldn't reload: ${(err as Error).message}`);
    }
    setConflict(null);
  };

  const keepMine = async () => {
    const p = current.current;
    setConflict(null);
    if (!p) return;
    const e = entries.current.get(p);
    if (e) e.dirty = true;
    await save(p);
  };

  const overlay = props.placeholder ?? (props.file ? null : 'Select a file to start editing');

  return (
    <div className="editor-pane">
      {conflict && (
        <div className="bar bar-warn">
          <span>{conflict === 'deleted' ? 'This file was removed on disk.' : 'Changed on disk.'}</span>
          <span className="spacer" />
          {conflict === 'changed' && (
            <button className="link" onClick={() => void reloadFromBar()}>
              Reload
            </button>
          )}
          <button className="link" onClick={() => void keepMine()}>
            Keep mine
          </button>
        </div>
      )}
      <div className="editor-host" ref={host} />
      {overlay && <div className="editor-overlay">{overlay}</div>}
    </div>
  );
});
