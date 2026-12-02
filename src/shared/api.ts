// The contract between the main process and the renderer. The preload script
// exposes an object implementing TexPaneApi as `window.texpane`.

export type Severity = 'error' | 'warning';

export interface Diagnostic {
  /** Path relative to the open folder, forward slashes; null when the log names no file. */
  file: string | null;
  line: number | null;
  severity: Severity;
  message: string;
}

export interface TreeEntry {
  name: string;
  /** Relative to the open folder, forward slashes. */
  path: string;
  kind: 'file' | 'dir';
}

export interface FolderInfo {
  root: string;
  name: string;
  mainFile: string | null;
}

export type FsChange = {
  kind: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir';
  path: string;
};

export type EngineName = 'pdflatex' | 'xelatex' | 'lualatex';
export type EngineChoice = EngineName | 'auto';

export interface TexStatus {
  found: boolean;
  distribution: 'miktex' | 'texlive' | 'unknown' | null;
  version: string | null;
  engines: Partial<Record<EngineName, string>>;
}

export interface CompileResult {
  seq: number;
  ok: boolean;
  cancelled: boolean;
  /** PDF bytes, only when ok. */
  pdf: Uint8Array | null;
  pages: number | null;
  durationMs: number;
  engine: EngineName;
  mainFile: string;
  diagnostics: Diagnostic[];
  logTail: string;
}

export type ProviderId = 'claude' | 'codex';

export interface CliStatus {
  id: ProviderId;
  installed: boolean;
  path: string | null;
  version: string | null;
  error?: string;
}

export type ChatMode = 'edit' | 'ask';

export interface ChatContext {
  openFile: string | null;
  cursorLine: number | null;
  selection: { fromLine: number; toLine: number; text: string } | null;
}

export interface ChatRequest extends ChatContext {
  provider: ProviderId;
  mode: ChatMode;
  message: string;
}

export type AgentEvent =
  | { kind: 'start'; turnId: string; provider: ProviderId; mode: ChatMode }
  | { kind: 'text'; turnId: string; text: string }
  | { kind: 'tool'; turnId: string; label: string }
  | { kind: 'status'; turnId: string; text: string }
  | { kind: 'error'; turnId: string; message: string }
  | {
      kind: 'done';
      turnId: string;
      ok: boolean;
      stopped: boolean;
      sessionId: string | null;
      costUsd: number | null;
      changedFiles: string[];
      snapshotId: string | null;
      skippedLarge: string[];
    };

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  defaultFileName: string;
}

export interface PaneSizes {
  tree: number;
  preview: number;
  chat: number;
  treeOpen: boolean;
  chatOpen: boolean;
}

export interface Settings {
  recentFolders: string[];
  lastFolder: string | null;
  mainFileByFolder: Record<string, string>;
  engineByFolder: Record<string, EngineChoice>;
  provider: ProviderId;
  chatMode: ChatMode;
  models: { claude: string; codex: string };
  panes: PaneSizes;
  softWrap: boolean;
}

export interface TexPaneApi {
  openFolderDialog(): Promise<FolderInfo | null>;
  openFolder(root: string): Promise<FolderInfo>;
  /** Currently open folder, or null. */
  currentFolder(): Promise<FolderInfo | null>;
  listDir(rel: string): Promise<TreeEntry[]>;
  /** Text with '\n' line endings and no BOM. */
  readFile(rel: string): Promise<string>;
  writeFile(rel: string, content: string): Promise<void>;
  createFile(rel: string, content?: string): Promise<void>;
  createDir(rel: string): Promise<void>;
  rename(fromRel: string, toRel: string): Promise<void>;
  trash(rel: string): Promise<void>;
  setMainFile(rel: string): Promise<FolderInfo>;
  onFsChange(cb: (e: FsChange) => void): () => void;

  texStatus(): Promise<TexStatus>;
  /** Starts a compile now; the result arrives through onCompile. */
  compileNow(): Promise<void>;
  /** Latest result, if any (for a renderer that mounts after a compile). */
  latestCompile(): Promise<{ latest: CompileResult | null; lastGood: CompileResult | null }>;
  onCompile(cb: (r: CompileResult) => void): () => void;
  onCompileStart(cb: (seq: number) => void): () => void;
  setEngine(engine: EngineChoice): Promise<void>;
  exportPdf(): Promise<string | null>;

  detectClis(): Promise<CliStatus[]>;
  sendChat(req: ChatRequest): Promise<{ turnId: string }>;
  stopChat(): Promise<void>;
  newChat(): Promise<void>;
  undoTurn(snapshotId: string): Promise<{ restored: string[]; trashed: string[] }>;
  onAgentEvent(cb: (e: AgentEvent) => void): () => void;

  listTemplates(): Promise<TemplateInfo[]>;
  createFromTemplate(templateId: string, rel: string): Promise<void>;

  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  openExternal(url: string): Promise<void>;
}

/** IPC channel names. Invoke channels match TexPaneApi method names. */
export const IPC = {
  invoke: [
    'openFolderDialog',
    'openFolder',
    'currentFolder',
    'listDir',
    'readFile',
    'writeFile',
    'createFile',
    'createDir',
    'rename',
    'trash',
    'setMainFile',
    'texStatus',
    'compileNow',
    'latestCompile',
    'setEngine',
    'exportPdf',
    'detectClis',
    'sendChat',
    'stopChat',
    'newChat',
    'undoTurn',
    'listTemplates',
    'createFromTemplate',
    'getSettings',
    'updateSettings',
    'openExternal',
  ] as const,
  events: {
    fsChange: 'texpane:fsChange',
    compile: 'texpane:compile',
    compileStart: 'texpane:compileStart',
    agentEvent: 'texpane:agentEvent',
  },
} as const;

export type InvokeName = (typeof IPC.invoke)[number];
export const invokeChannel = (name: InvokeName): string => `texpane:${name}`;

/** Where each assistant CLI can be installed from. */
export const INSTALL_URLS: Record<ProviderId, string> = {
  claude: 'https://docs.claude.com/en/docs/claude-code/setup',
  codex: 'https://developers.openai.com/codex/cli',
};

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
};

/** Fixed requests behind the quick-action buttons in the chat. */
export const QUICK_ACTIONS: { id: 'fix' | 'onepage' | 'tighten' | 'proofread'; label: string; message: string }[] = [
  { id: 'fix', label: 'Fix errors', message: 'Fix the compile errors' },
  {
    id: 'onepage',
    label: 'Fit to one page',
    message: 'Make the resume fit on one page without dropping content: tighten spacing and wording first',
  },
  {
    id: 'tighten',
    label: 'Tighten bullets',
    message: 'Tighten the bullet points: strong verbs, numbers where present, no filler',
  },
  {
    id: 'proofread',
    label: 'Proofread',
    message: 'Proofread for spelling, grammar and consistency; fix only clear mistakes',
  },
];
