import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  PROVIDER_NAMES,
  type ChatMode,
  type CliStatus,
  type CompileResult,
  type Diagnostic,
  type EngineChoice,
  type FolderInfo,
  type PaneSizes,
  type ProviderId,
  type Settings,
  type TexStatus,
} from '@shared/api';
import { ChatPanel } from './components/ChatPanel';
import { EditorPane, type EditorHandle } from './components/EditorPane';
import { FileTree } from './components/FileTree';
import { NewResumeDialog } from './components/NewResumeDialog';
import { PreviewPane } from './components/PreviewPane';
import { ProblemsList } from './components/ProblemsList';
import { SettingsDialog } from './components/SettingsDialog';
import { Resizer } from './components/SplitPane';
import { StatusBar } from './components/StatusBar';
import { Toolbar } from './components/Toolbar';
import { Welcome } from './components/Welcome';
import { chatReducer, initialChat, looksBinary } from './logic';

const DEFAULT_PANES: PaneSizes = { tree: 220, preview: 520, chat: 340, treeOpen: true, chatOpen: true };
const MIN = { tree: 140, editor: 260, preview: 240, chat: 260 };
const RESUME_MARKER = /%\s*texpane:\s*resume/i;

interface Toast {
  text: string;
  error: boolean;
  id: number;
}

export function App() {
  const editor = useRef<EditorHandle>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [tex, setTex] = useState<TexStatus | null>(null);
  const [clis, setClis] = useState<CliStatus[] | null>(null);
  const [latest, setLatest] = useState<CompileResult | null>(null);
  const [lastGood, setLastGood] = useState<CompileResult | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [goto, setGoto] = useState<{ path: string; line: number; id: number } | null>(null);
  const [chat, dispatch] = useReducer(chatReducer, initialChat);
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [turnProvider, setTurnProvider] = useState<ProviderId>('claude');
  const [dialog, setDialog] = useState<'resume' | 'settings' | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [resumeMarked, setResumeMarked] = useState(false);
  const [panes, setPanes] = useState<PaneSizes>(DEFAULT_PANES);
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const dragStart = useRef(panes);
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;
  const toastId = useRef(0);

  const say = useCallback((text: string, error = true) => {
    const id = ++toastId.current;
    setToast({ text, error, id });
    window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 6000);
  }, []);
  const fail = useCallback((m: string) => say(m, true), [say]);

  const savePanes = (next: PaneSizes) => {
    setPanes(next);
    void window.texpane.updateSettings({ panes: next }).catch(() => undefined);
  };

  const flush = useCallback(async () => {
    await editor.current?.flush();
  }, []);

  // ---- folder lifecycle ----
  const rootRef = useRef<string | null>(null);
  const adoptFolder = useCallback((info: FolderInfo) => {
    if (rootRef.current !== info.root) {
      rootRef.current = info.root;
      setOpenFile(info.mainFile);
      setNotice(null);
      setDirty(new Set());
      dispatch({ kind: 'reset' });
      setUndone(new Set());
      setLatest(null);
      setLastGood(null);
      setCompiling(false);
      void window.texpane.latestCompile().then((r) => {
        if (rootRef.current !== info.root) return;
        setLatest(r.latest);
        setLastGood(r.lastGood);
      });
    }
    setFolder(info);
    void window.texpane.getSettings().then(setSettings);
  }, []);

  const openFolderDialog = async () => {
    try {
      await flush(); // the dialog switches folders in the main process
      const info = await window.texpane.openFolderDialog();
      if (info) adoptFolder(info);
    } catch (e) {
      fail((e as Error).message);
    }
  };

  const openRecent = async (root: string) => {
    try {
      await flush();
      adoptFolder(await window.texpane.openFolder(root));
    } catch (e) {
      fail(`Couldn't open ${root}: ${(e as Error).message}`);
    }
  };

  // ---- mount ----
  useEffect(() => {
    void (async () => {
      const [s, f] = await Promise.all([window.texpane.getSettings(), window.texpane.currentFolder()]);
      setSettings(s);
      setPanes(s.panes ?? DEFAULT_PANES);
      if (f) adoptFolder(f);
      setReady(true);
    })().catch((e) => fail((e as Error).message));
    window.texpane.texStatus().then(setTex, () => setTex({ found: false, distribution: null, version: null, engines: {} }));
    window.texpane.detectClis().then(setClis, () => setClis([]));
  }, [adoptFolder, fail]);

  useEffect(() => {
    const offs = [
      window.texpane.onCompileStart(() => setCompiling(true)),
      window.texpane.onCompile((r) => {
        setCompiling(false);
        if (r.cancelled) return;
        setLatest((prev) => (prev && prev.seq > r.seq ? prev : r));
        if (r.ok) setLastGood((prev) => (prev && prev.seq > r.seq ? prev : r));
      }),
      window.texpane.onAgentEvent((e) => {
        dispatch(e);
        if (e.kind === 'done') {
          const paths = new Set(e.changedFiles);
          if (openFileRef.current) paths.add(openFileRef.current);
          void editor.current?.reloadFromDisk([...paths]);
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  useEffect(() => {
    if (!folder?.mainFile) {
      setResumeMarked(false);
      return;
    }
    let live = true;
    window.texpane
      .readFile(folder.mainFile)
      .then((t) => live && setResumeMarked(RESUME_MARKER.test(t)))
      .catch(() => live && setResumeMarked(false));
    return () => {
      live = false;
    };
  }, [folder?.mainFile, latest?.seq]);

  // ---- files ----
  const openPath = useCallback((path: string) => {
    if (looksBinary(path)) {
      setOpenFile(null);
      setNotice("This file can't be edited here");
      return;
    }
    setNotice(null);
    setOpenFile(path);
  }, []);

  const onDirtyChange = useCallback((path: string, d: boolean) => {
    setDirty((prev) => {
      if (prev.has(path) === d) return prev;
      const n = new Set(prev);
      if (d) n.add(path);
      else n.delete(path);
      return n;
    });
  }, []);

  const onPathChanged = useCallback((from: string, to: string | null) => {
    const cur = openFileRef.current;
    const inside = (p: string | null) => p !== null && (p === from || p.startsWith(`${from}/`));
    if (to === null) {
      editor.current?.forget(from);
      if (inside(cur)) setOpenFile(null);
    } else {
      editor.current?.renamed(from, to);
      if (inside(cur)) setOpenFile(to + (cur as string).slice(from.length));
    }
    setFolder((f) => {
      if (!f?.mainFile || !inside(f.mainFile)) return f;
      return { ...f, mainFile: to === null ? null : to + f.mainFile.slice(from.length) };
    });
  }, []);

  const diagnostics = useMemo<Diagnostic[]>(() => latest?.diagnostics ?? [], [latest]);
  const fileDiagnostics = useMemo(
    () => diagnostics.filter((d) => d.file !== null && d.file === openFile),
    [diagnostics, openFile],
  );

  const pickProblem = (d: Diagnostic) => {
    if (!d.file) return;
    openPath(d.file);
    if (d.line) setGoto({ path: d.file, line: d.line, id: Date.now() });
  };

  // ---- actions ----
  const compile = useCallback(async () => {
    try {
      await flush();
      await window.texpane.compileNow();
    } catch (e) {
      fail((e as Error).message);
    }
  }, [flush, fail]);

  const exportPdf = useCallback(async () => {
    try {
      const out = await window.texpane.exportPdf();
      if (out) say(`Exported to ${out}`, false);
    } catch (e) {
      fail((e as Error).message);
    }
  }, [say, fail]);

  const setEngine = async (engine: EngineChoice) => {
    if (!folder || !settings) return;
    try {
      await window.texpane.setEngine(engine);
      setSettings(await window.texpane.updateSettings({ engineByFolder: { ...settings.engineByFolder, [folder.root]: engine } }));
    } catch (e) {
      fail((e as Error).message);
    }
  };

  const updateSettings = (patch: Partial<Settings>) =>
    window.texpane.updateSettings(patch).then(setSettings, (e) => fail((e as Error).message));

  const send = async (message: string) => {
    if (!settings || !folder) return;
    try {
      await flush();
      const ctx = editor.current?.getContext() ?? { openFile: null, cursorLine: null, selection: null };
      dispatch({ kind: 'user', text: message, mode: settings.chatMode });
      setTurnProvider(settings.provider);
      await window.texpane.sendChat({ provider: settings.provider, mode: settings.chatMode, message, ...ctx });
    } catch (e) {
      dispatch({ kind: 'localError', message: (e as Error).message });
    }
  };

  const undo = async (snapshotId: string) => {
    try {
      await flush();
      const r = await window.texpane.undoTurn(snapshotId);
      setUndone((s) => new Set(s).add(snapshotId));
      for (const t of r.trashed) onPathChanged(t, null);
      await editor.current?.reloadFromDisk(r.restored);
    } catch (e) {
      fail((e as Error).message);
    }
  };

  const recheck = () => {
    setClis(null);
    window.texpane.detectClis().then(setClis, () => setClis([]));
  };

  const toggleTree = useCallback(() => savePanes({ ...panesRef.current, treeOpen: !panesRef.current.treeOpen }), []);
  const toggleChat = useCallback(() => savePanes({ ...panesRef.current, chatOpen: !panesRef.current.chatOpen }), []);

  // ---- keyboard ----
  const keys = useRef<Record<string, () => void>>({});
  keys.current = {
    o: () => void openFolderDialog(),
    s: () => void flush(),
    Enter: () => void compile(),
    e: () => void exportPdf(),
    l: toggleChat,
    b: toggleTree,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const fn = keys.current[k];
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation(); // beat the editor's own bindings (Ctrl+Enter, Ctrl+L)
      fn();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ---- pane sizing ----
  const maxFor = (key: 'tree' | 'preview' | 'chat') => {
    const p = dragStart.current;
    const others =
      (key !== 'tree' && p.treeOpen ? p.tree : 0) +
      (key !== 'preview' ? p.preview : 0) +
      (key !== 'chat' && p.chatOpen ? p.chat : 0);
    return Math.max(MIN[key], window.innerWidth - others - MIN.editor - 12);
  };
  const resize = (key: 'tree' | 'preview' | 'chat', delta: number) => {
    const grow = key === 'tree' ? delta : -delta;
    const v = Math.min(maxFor(key), Math.max(MIN[key], dragStart.current[key] + grow));
    setPanes((p) => ({ ...p, [key]: v }));
  };
  const resizer = (key: 'tree' | 'preview' | 'chat') => (
    <Resizer
      onStart={() => (dragStart.current = panesRef.current)}
      onDrag={(d) => resize(key, d)}
      onEnd={() => savePanes(panesRef.current)}
    />
  );

  if (!ready || !settings) return <div className="app" />;

  const editing = chat.busy && chat.mode === 'edit';
  const engine = (folder && settings.engineByFolder[folder.root]) || 'auto';
  const folderOpen = (info: FolderInfo) => adoptFolder(info);

  return (
    <div className="app">
      <Toolbar
        folderName={folder?.name ?? null}
        recents={settings.recentFolders}
        engine={engine}
        compiling={compiling}
        treeOpen={panes.treeOpen}
        chatOpen={panes.chatOpen}
        onOpenFolder={() => void openFolderDialog()}
        onOpenRecent={(r) => void openRecent(r)}
        onNewResume={() => {
          void flush();
          setDialog('resume');
        }}
        onCompile={() => void compile()}
        onExport={() => void exportPdf()}
        onEngine={(e) => void setEngine(e)}
        onToggleTree={toggleTree}
        onToggleChat={toggleChat}
        onSettings={() => setDialog('settings')}
      />
      <div className="main">
        {!folder ? (
          <>
            <Welcome
              recents={settings.recentFolders}
              tex={tex}
              onOpenFolder={() => void openFolderDialog()}
              onOpenRecent={(r) => void openRecent(r)}
              onNewResume={() => setDialog('resume')}
            />
            {panes.chatOpen && (
              <div className="pane" style={{ width: panes.chat }}>
                {renderChat()}
              </div>
            )}
          </>
        ) : (
          <>
            {panes.treeOpen && (
              <>
                <div className="pane" style={{ width: panes.tree }}>
                  <FileTree
                    folder={folder}
                    openFile={openFile}
                    dirty={dirty}
                    flush={flush}
                    onOpen={openPath}
                    onFolder={setFolder}
                    onPathChanged={onPathChanged}
                    onError={fail}
                  />
                </div>
                {resizer('tree')}
              </>
            )}
            <div className="pane grow editor-col">
              {editing && (
                <div className="bar bar-accent">
                  <span>{PROVIDER_NAMES[turnProvider]} is editing…</span>
                  <span className="spacer" />
                  <button className="link" onClick={() => void window.texpane.stopChat()}>
                    Stop
                  </button>
                </div>
              )}
              <EditorPane
                key={folder.root}
                ref={editor}
                file={openFile}
                placeholder={notice}
                readOnly={editing}
                softWrap={settings.softWrap}
                diagnostics={fileDiagnostics}
                goto={goto}
                onDirtyChange={onDirtyChange}
                onNotice={fail}
              />
              <ProblemsList diagnostics={diagnostics} onPick={pickProblem} />
            </div>
            {resizer('preview')}
            <div className="pane" style={{ width: panes.preview }}>
              <PreviewPane lastGood={lastGood} latest={latest} compiling={compiling} hasFolder />
            </div>
            {panes.chatOpen && (
              <>
                {resizer('chat')}
                <div className="pane" style={{ width: panes.chat }}>
                  {renderChat()}
                </div>
              </>
            )}
          </>
        )}
      </div>
      <StatusBar
        latest={latest}
        lastGood={lastGood}
        tex={tex}
        mainFile={folder?.mainFile ?? null}
        resumeMarked={resumeMarked}
        compiling={compiling}
      />
      {dialog === 'resume' && (
        <NewResumeDialog
          folder={folder}
          onFolder={folderOpen}
          onCreated={(info, rel) => {
            setFolder(info);
            openPath(rel);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'settings' && (
        <SettingsDialog settings={settings} onSave={(p) => void updateSettings(p)} onClose={() => setDialog(null)} />
      )}
      {toast && (
        <div className={`toast ${toast.error ? 'toast-error' : ''}`} onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </div>
  );

  function renderChat() {
    return (
      <ChatPanel
        state={chat}
        clis={clis}
        provider={settings!.provider}
        mode={settings!.chatMode}
        hasFolder={!!folder}
        undone={undone}
        onProvider={(provider: ProviderId) => void updateSettings({ provider })}
        onMode={(chatMode: ChatMode) => void updateSettings({ chatMode })}
        onSend={(m) => void send(m)}
        onStop={() => void window.texpane.stopChat()}
        onNewChat={() => {
          void window.texpane.newChat();
          dispatch({ kind: 'reset' });
          setUndone(new Set());
        }}
        onRecheck={recheck}
        onUndo={(id) => void undo(id)}
      />
    );
  }
}
