# TexPane Implementation Plan

**Goal:** A Windows Electron app that edits LaTeX in a chosen folder, shows a live compiled PDF beside the editor, and offers a Claude Code / Codex chat sidebar that can fix the document, with one-click undo.

**Architecture:** Main process owns files, compiles and CLI processes; the renderer is a sandboxed React UI that talks to it only through the typed `window.texpane` API in `src/shared/api.ts`. TeX runs the installed engine directly; the assistants run as child processes with prompts on stdin and JSONL on stdout, normalized into one event type.

**Tech Stack:** Electron 45, electron-vite 6, Vite 8, React 19, TypeScript ~5.9.3, CodeMirror 6 (+ `@codemirror/legacy-modes` stex), pdfjs-dist 6, chokidar 6, vitest 5, electron-builder 26, @playwright/test 1.65 (Electron driver).

**Spec:** `docs/design.md`

## Global Constraints

- Windows 10/11 target. Node 24 for development.
- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; font-src 'self' data:`.
- Every path coming from the renderer goes through `resolveInside(root, rel)`; relative paths use forward slashes.
- No user text ever goes into a child process argument list; prompts go through stdin.
- Deletes go through `shell.trashItem`. File writes are atomic (temp file + rename).
- Build output goes to `%LOCALAPPDATA%\TexPane\build\<folderHash>`; snapshots to `%LOCALAPPDATA%\TexPane\snapshots\<folderHash>\<id>`. In tests both base dirs come from the `TEXPANE_DATA_DIR` env var.
- Theme: bg `#262626`, panels `#2e2e2e`, borders `#3a3a3a`, text `#d1d1d1`, muted `#8a8a8a`, accent `#ff6c52`, ok `#7fc77f`, warn `#e6b450`, error `#ff6c6c`. UI font `Bahnschrift, "Segoe UI", sans-serif`; editor font `"Cascadia Mono", Consolas, monospace`.

## Review Focus

1. **Paths with spaces and accents** (`C:\Users\x\My Résumé\resume.tex`): compile, export and assistant runs must work. Pinned by `compile.test.ts › compiles in a folder with spaces and accents` (Task 3).
2. **Typing during a slow compile**: an older compile finishing after a newer one must never replace the newer preview. Pinned by `compileService.test.ts › drops stale results` (Task 3).
3. **Autosave vs outside edits**: the app's own writes must not raise "changed on disk", and a real outside edit to a dirty buffer must not be silently overwritten. Pinned by `workspace.test.ts › suppresses watcher events for its own writes` (Task 2) and the renderer conflict bar (Task 6).
4. **CRLF and BOM files**: opening and saving a CRLF or BOM file must not rewrite every line. Pinned by `workspace.test.ts › keeps CRLF and BOM on write` (Task 2).
5. **CLI failures** (not installed, not signed in, non-JSON noise on stdout, non-zero exit): the chat shows an error and the app keeps working. Pinned by `claude.test.ts › ignores non-JSON lines`, `runner.test.ts › reports a failed exit` (Task 4).

---

## File map

```
package.json, electron.vite.config.ts, tsconfig.json, tsconfig.node.json, tsconfig.web.json,
vitest.config.ts, electron-builder.yml, .gitignore, LICENSE, README.md, .github/workflows/ci.yml
build/icon.ico, build/icon.png
src/shared/api.ts                 IPC contract (types + channel names)         Task 1
src/main/paths.ts                 resolveInside, folderHash, dataDirs           Task 1
src/main/proc.ts                  spawnCli (handles .cmd shims), killTree       Task 1
src/main/settings.ts              SettingsStore                                 Task 2
src/main/workspace/workspace.ts   Workspace                                     Task 2
src/main/tex/detect.ts            detectTex                                     Task 3
src/main/tex/engine.ts            pickEngine                                    Task 3
src/main/tex/logParser.ts         parseLog, needsRerun, pagesFromLog              Task 3
src/main/tex/compile.ts           compileTex                                    Task 3
src/main/tex/compileService.ts    CompileService                                Task 3
src/main/agents/detect.ts         detectClis, refreshedPath                     Task 4
src/main/agents/claude.ts         claudeArgs, ClaudeParser                      Task 4
src/main/agents/codex.ts          codexArgs, CodexParser                        Task 4
src/main/agents/prompt.ts         buildPrompt, QUICK_ACTIONS                    Task 4
src/main/agents/snapshot.ts       takeSnapshot, diffSnapshot, restoreSnapshot   Task 4
src/main/agents/runner.ts         AgentRunner                                   Task 4
src/main/templates/*.tex, index.ts  templates                                   Task 5
src/renderer/**                   UI                                            Task 6
src/preload/index.ts, src/main/index.ts   wiring                                Task 7
test/**                           vitest + e2e                                  each task
```

---

### Task 1: Scaffold, contract and shared helpers

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig*.json`, `vitest.config.ts`, `.gitignore`, `src/shared/api.ts`, `src/main/paths.ts`, `src/main/proc.ts`, minimal `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`
- Test: `test/main/paths.test.ts`, `test/main/proc.test.ts`

**Interfaces — Produces** (`src/shared/api.ts`, used by every task):

```ts
export type Severity = 'error' | 'warning';
export interface Diagnostic { file: string | null; line: number | null; severity: Severity; message: string }
export interface TreeEntry { name: string; path: string; kind: 'file' | 'dir' }        // path relative, '/'
export interface FolderInfo { root: string; name: string; mainFile: string | null }
export type FsChange = { kind: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir'; path: string };
export type EngineName = 'pdflatex' | 'xelatex' | 'lualatex';
export type EngineChoice = EngineName | 'auto';
export interface TexStatus { found: boolean; distribution: 'miktex' | 'texlive' | 'unknown' | null; version: string | null; engines: Partial<Record<EngineName, string>> }
export interface CompileResult {
  seq: number; ok: boolean; cancelled: boolean; pdf: Uint8Array | null; pages: number | null;
  durationMs: number; engine: EngineName; mainFile: string; diagnostics: Diagnostic[]; logTail: string;
}
export type ProviderId = 'claude' | 'codex';
export interface CliStatus { id: ProviderId; installed: boolean; path: string | null; version: string | null; error?: string }
export type ChatMode = 'edit' | 'ask';
export interface ChatContext { openFile: string | null; cursorLine: number | null; selection: { fromLine: number; toLine: number; text: string } | null }
export interface ChatRequest extends ChatContext { provider: ProviderId; mode: ChatMode; message: string }
export type AgentEvent =
  | { kind: 'start'; turnId: string; provider: ProviderId; mode: ChatMode }
  | { kind: 'text'; turnId: string; text: string }            // append to the current reply
  | { kind: 'tool'; turnId: string; label: string }
  | { kind: 'status'; turnId: string; text: string }
  | { kind: 'error'; turnId: string; message: string }
  | { kind: 'done'; turnId: string; ok: boolean; stopped: boolean; sessionId: string | null; costUsd: number | null;
      changedFiles: string[]; snapshotId: string | null; skippedLarge: string[] };
export interface TemplateInfo { id: string; name: string; description: string; defaultFileName: string }
export interface Settings {
  recentFolders: string[]; lastFolder: string | null;
  mainFileByFolder: Record<string, string>; engineByFolder: Record<string, EngineChoice>;
  provider: ProviderId; chatMode: ChatMode; models: { claude: string; codex: string };
  panes: { tree: number; preview: number; chat: number; treeOpen: boolean; chatOpen: boolean };
  softWrap: boolean;
}
export interface TexPaneApi {
  openFolderDialog(): Promise<FolderInfo | null>;
  openFolder(root: string): Promise<FolderInfo>;
  listDir(rel: string): Promise<TreeEntry[]>;
  readFile(rel: string): Promise<string>;               // '\n' line endings, no BOM
  writeFile(rel: string, content: string): Promise<void>;
  createFile(rel: string, content?: string): Promise<void>;
  createDir(rel: string): Promise<void>;
  rename(fromRel: string, toRel: string): Promise<void>;
  trash(rel: string): Promise<void>;
  setMainFile(rel: string): Promise<FolderInfo>;
  onFsChange(cb: (e: FsChange) => void): () => void;
  texStatus(): Promise<TexStatus>;
  compileNow(): Promise<void>;                          // result arrives via onCompile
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
export const IPC = { /* one 'texpane:<name>' string per method above; events: 'texpane:fsChange', 'texpane:compile', 'texpane:compileStart', 'texpane:agentEvent' */ } as const;
```

`src/main/paths.ts`:
- `resolveInside(root: string, rel: string): string` — absolute path; throws `Error('Path outside folder')` if the result is not `root` or under it (case-insensitive on Windows, after `path.resolve`).
- `toRel(root: string, abs: string): string` — forward slashes.
- `folderHash(root: string): string` — first 16 hex chars of sha256 of the lower-cased resolved path.
- `dataDirs(): { build: string; snapshots: string; base: string }` — base is `process.env.TEXPANE_DATA_DIR ?? %LOCALAPPDATA%\TexPane`.

`src/main/proc.ts`:
- `spawnCli(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }): ChildProcess` — `.cmd`/`.bat` paths spawn with `shell: true` (arguments are fixed tokens only); everything else `shell: false`; `windowsHide: true`; stdio pipes.
- `killTree(pid: number): Promise<void>` — `taskkill /pid <pid> /T /F` on Windows, `process.kill` elsewhere; never throws.
- `runCapture(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }>`.

- [ ] **Step 1:** Write `package.json` (name `texpane`, productName `TexPane`, version `0.1.0`, main `out/main/index.js`, scripts `dev` = `electron-vite dev`, `build` = `electron-vite build`, `typecheck` = `tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json`, `test` = `vitest run`, `e2e` = `playwright test`, `dist` = `npm run build && electron-builder --win`), configs, and install the stack listed above.
- [ ] **Step 2:** Write `test/main/paths.test.ts`: `resolveInside('C:\\r', 'a/b.tex')` ends with `a\\b.tex`; `'../x'`, `'C:\\other\\x'` and `'a/../../x'` throw; `'A/B.TEX'` inside a lower-case root passes; `folderHash` equal for `C:\\R\\` and `c:\\r`. `test/main/proc.test.ts`: `runCapture('node', ['-e','console.log(1)'], 5000)` gives stdout `1`; `killTree` on a `node -e "setInterval(()=>{},1000)"` child makes it exit.
- [ ] **Step 3:** Run `npx vitest run test/main` → FAIL (modules missing).
- [ ] **Step 4:** Implement `src/shared/api.ts`, `paths.ts`, `proc.ts`; a minimal main/preload/renderer that opens a window showing "TexPane".
- [ ] **Step 5:** `npx vitest run test/main` → PASS; `npm run typecheck` → no errors; `npm run build` → `out/` produced.
- [ ] **Step 6:** Commit `chore: scaffold TexPane with IPC contract and helpers`.

---

### Task 2: Workspace and settings

**Files:** Create `src/main/workspace/workspace.ts`, `src/main/settings.ts`. Test `test/main/workspace.test.ts`, `test/main/settings.test.ts`.

**Interfaces:**
- Consumes: `resolveInside`, `toRel` (Task 1); types `TreeEntry`, `FolderInfo`, `FsChange`, `Settings`.
- Produces:
  - `class Workspace extends EventEmitter` (event `'change'` with `FsChange`)
    - `static async open(root: string, preferredMain?: string | null): Promise<Workspace>`; `root: string`; `info(): FolderInfo`
    - `list(rel: string): Promise<TreeEntry[]>` — dirs first, then files, each alphabetical (case-insensitive); hides `.git`, `node_modules`, `.DS_Store`, and files ending `.aux .log .out .toc .fls .fdb_latexmk .synctex.gz .bbl .blg .bcf .run.xml .xdv`.
    - `read(rel): Promise<string>`, `write(rel, content): Promise<void>`, `createFile(rel, content = '')` (fails if exists), `createDir(rel)`, `rename(from, to)` (fails if target exists), `trash(rel)` (uses an injected `trashFn`, default `shell.trashItem`)
    - `setMainFile(rel): FolderInfo`; `detectMainFile(): Promise<string | null>` — first `.tex` in the root (alphabetical) whose text contains `\documentclass`, else first in subfolders (breadth-first, depth ≤ 3), else null.
    - `startWatching(): void`, `close(): Promise<void>`
  - Constructor option `{ trashFn?: (abs: string) => Promise<void> }` for tests.
  - `class SettingsStore` — `constructor(file: string)`, `get(): Settings`, `update(patch: Partial<Settings>): Settings` (shallow merge; `panes` and `models` merged one level deep), `addRecent(root)` (front, dedupe case-insensitive, max 10). Writes atomically; a missing or corrupt file yields defaults (`provider 'claude'`, `chatMode 'edit'`, panes `{ tree: 240, preview: 520, chat: 360, treeOpen: true, chatOpen: true }`, `softWrap true`, models `''`).

- [ ] **Step 1: Write failing tests** in `test/main/workspace.test.ts` (temp dir per test):
  - `lists dirs first and hides build files` — given `b.tex, a.aux, sub/, .git/, A.cls` → `['sub','A.cls','b.tex']`.
  - `keeps CRLF and BOM on write` — file bytes `\uFEFFa\r\nb\r\n`; `read` returns `'a\nb\n'`; `write('x.tex','a\nc\n')` leaves bytes `\uFEFFa\r\nc\r\n`.
  - `writes atomically` — after `write`, no `*.tmp` files remain in the folder.
  - `suppresses watcher events for its own writes` — `startWatching()`, `write('a.tex', 'x')`, wait 600 ms → no `'change'` for `a.tex`; then `fs.writeFile` from the test → one `'change'` event with path `a.tex`.
  - `detects the main file` — `notes.tex` (no documentclass) and `resume.tex` (has it) → `resume.tex`.
  - `refuses paths outside the folder` — `read('../x')` rejects.
  - `trash calls trashFn with the absolute path`.
  - `settings.test.ts`: defaults on missing file; corrupt JSON → defaults; `update({ panes: { tree: 300 } as any })` keeps other pane fields; `addRecent` dedupes and caps at 10.
- [ ] **Step 2:** `npx vitest run test/main/workspace.test.ts test/main/settings.test.ts` → FAIL.
- [ ] **Step 3:** Implement. EOL/BOM: remember per-file `{ eol, bom }` from the last `read` (default `'\n'`, no BOM, for new files) and re-apply in `write`. Self-write suppression: keep `Map<rel, sha1 of bytes written>` and drop a chokidar `change` whose file hash matches (entry cleared after it matches once or after 5 s). chokidar options: `ignoreInitial: true`, `awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }`, same ignore list as `list`.
- [ ] **Step 4:** Tests → PASS. `npm run typecheck` → clean.
- [ ] **Step 5:** Commit `feat: workspace file access, watcher and settings`.

---

### Task 3: TeX detection, compile and compile service

**Files:** Create `src/main/tex/{detect,engine,logParser,compile,compileService}.ts`. Test `test/main/tex/*.test.ts`, fixtures `test/fixtures/tex/*.log` (captured from real runs: one clean, one undefined control sequence, one missing file, one overfull hbox warning, one rerun request), `test/fixtures/tex/ok/main.tex`, `test/fixtures/tex/broken/main.tex`.

**Interfaces:**
- Consumes: `runCapture`, `killTree`, `spawnCli`, `dataDirs`, `folderHash`, `toRel` (Task 1); `Workspace` events (Task 2, wired in Task 7).
- Produces:
  - `detectTex(): Promise<TexStatus>` — `where.exe` each engine; distribution from `pdflatex --version` first line (`MiKTeX` → `'miktex'`, `TeX Live` → `'texlive'`).
  - `pickEngine(source: string, choice: EngineChoice): EngineName` — non-`auto` choice wins; magic comment `% !TEX program = <name>` (case-insensitive, first 20 lines) next; `\usepackage{fontspec}` or `{unicode-math}` (also inside a package list) → `xelatex`; else `pdflatex`.
  - `parseLog(log: string, mainDir: string, root: string): Diagnostic[]` — `-file-line-error` lines `./x.tex:12: msg` / `C:/.../x.tex:12: msg` → error with file relative to `root`; `! msg` + `l.<n>` → error on that line in the main file; `LaTeX Warning: ... on input line <n>` and `Package <p> Warning:` → warning; `Overfull \hbox ... at lines a--b` → warning at line a; `! LaTeX Error: File `x.sty' not found.` → error with message kept. Dedupe identical entries. Cap at 200.
  - `needsRerun(log: string): boolean` — `Rerun to get`, `Label(s) may have changed`, `Rerun LaTeX`.
  - `pagesFromLog(log: string): number | null` — `Output written on .* \((\d+) pages?`.
  - `compileTex(opts: { root: string; mainRel: string; engine: EngineName; texStatus: TexStatus; signal: AbortSignal }): Promise<Omit<CompileResult, 'seq'>>` — builds in `dataDirs().build/<folderHash(root)>`, mirrors subfolders of the main file's folder (depth ≤ 4, skipping `.git`/`node_modules`) as empty dirs there, runs `<engine> [-enable-installer if miktex] -interaction=nonstopmode -halt-on-error -file-line-error -synctex=1 -output-directory=<build> <main file name>` with cwd = main file's folder; bibtex/biber pass and reruns as in the design (max 3 engine runs); 60 s timeout; abort → `killTree` and `{ cancelled: true, ok: false }`; `ok` = exit 0 and PDF exists; `pdf` = bytes of `<build>/<main>.pdf` when it exists (even on failure, so a partially good PDF is not shown — set `pdf` only when `ok`); `logTail` = last 4000 chars.
  - `class CompileService extends EventEmitter` (events `'start'` (seq), `'result'` (CompileResult))
    - `constructor(deps: { compile: typeof compileTex; getTarget: () => { root: string; mainRel: string; engine: EngineName } | null; texStatus: () => Promise<TexStatus>; debounceMs?: number })` (default 800)
    - `request(): void` — debounced; `now(): Promise<void>` — immediate; a new run aborts the running one; results carry increasing `seq`; a result with `seq` lower than the last emitted is dropped; cancelled results are not emitted.
    - `lastGood(): CompileResult | null` (last `ok` result, for Export PDF and the prompt), `latest(): CompileResult | null`.

- [ ] **Step 1: Write failing tests:**
  - `engine.test.ts`: magic comment → xelatex; `\usepackage[no-math]{fontspec}` → xelatex; `\usepackage{amsmath,unicode-math}` → xelatex; plain → pdflatex; choice `lualatex` overrides a magic comment.
  - `logParser.test.ts` on each fixture log: undefined control sequence → one error at its line in `main.tex`; missing `.sty` → error mentioning the file; overfull → warning; `needsRerun` true only for the rerun fixture; `pagesFromLog(clean) === 1`.
  - `compileService.test.ts` with a fake `compile` whose duration is controlled: two `request()` within the debounce → one compile; `now()` while one runs → first receives an aborted signal; `drops stale results` — make run 1 resolve after run 2 → only run 2's result emitted.
  - `compile.test.ts` (wrap in `describe.skipIf(!hasTex)`): `ok` fixture → `ok`, `pages === 1`, pdf starts with `%PDF`; `broken` fixture → `!ok`, a diagnostic on the broken line; `compiles in a folder with spaces and accents` — copy `ok` into `<tmp>/My Résumé/` → `ok`; no `.aux`/`.log` created in the source folder.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Capture the fixture logs by compiling small `.tex` files with the local pdflatex (record the exact command in a comment at the top of `logParser.test.ts`), then implement.
- [ ] **Step 4:** `npx vitest run test/main/tex` → PASS (compile tests run, not skipped, on this machine).
- [ ] **Step 5:** Commit `feat: tex detection, log parsing and live compile service`.

---

### Task 4: Assistants (detection, runners, prompt, snapshots)

**Files:** Create `src/main/agents/{detect,claude,codex,prompt,snapshot,runner}.ts`. Test `test/main/agents/*.test.ts` using `test/fixtures/agents/claude-edit.jsonl` and `codex-edit.jsonl` (already in the repo, captured from Claude Code 2.1.334 and Codex 0.172.0) plus hand-written `claude-error.jsonl` (a `result` with `is_error: true`, `subtype: "error_during_execution"`, and `permission_denials: [{ tool_name: "Bash" }]`) and `codex-error.jsonl` (`thread.started`, `turn.started`, `{"type":"error","message":"stream disconnected"}`, `{"type":"turn.failed","error":{"message":"unauthorized"}}`).

**Interfaces:**
- Consumes: `spawnCli`, `killTree`, `runCapture`, `dataDirs`, `folderHash`, `toRel` (Task 1); types `AgentEvent`, `ChatRequest`, `CliStatus`, `CompileResult`.
- Produces:
  - `refreshedPath(): Promise<string>` — current `PATH` plus user and machine `Path` from `reg query` (`HKCU\Environment`, `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment`), env vars expanded, deduped.
  - `detectClis(): Promise<CliStatus[]>` — order `[claude, codex]`; lookup `where.exe <name>` with the refreshed PATH, then the known paths from the design; version from `<path> --version` (10 s timeout), first line trimmed; missing → `installed: false, path: null, version: null`.
  - `INSTALL_URLS: Record<ProviderId, string>` — `claude`: `https://docs.claude.com/en/docs/claude-code/setup`, `codex`: `https://developers.openai.com/codex/cli`.
  - `claudeArgs(o: { mode: ChatMode; sessionId: string | null; model: string }): string[]` — `['-p','--output-format','stream-json','--verbose','--include-partial-messages']` + edit: `['--permission-mode','acceptEdits','--allowedTools','Read,Edit,Write,Glob,Grep']`, ask: `['--allowedTools','Read,Glob,Grep']` + `['--resume', id]` if session + `['--model', m]` if model.
  - `codexArgs(o: same): string[]` — new: `['exec','--json','--skip-git-repo-check','-c','sandbox_mode=<workspace-write|read-only>', ...model, '-']`; resume: `['exec','resume','--json','--skip-git-repo-check','-c','sandbox_mode=<mode>', ...model, id, '-']`; model → `['-m', m]`.
  - `interface ParsedEvent` = `{ kind: 'text'; text: string } | { kind: 'tool'; label: string } | { kind: 'status'; text: string } | { kind: 'error'; message: string } | { kind: 'session'; id: string } | { kind: 'final'; ok: boolean; costUsd: number | null }`.
  - `class ClaudeParser { push(line: string): ParsedEvent[] }` — `system/init` → session; `stream_event` `text_delta` → text; `assistant` message `tool_use` → tool label (`Read`/`Edit`/`Write` → `"Read resume.tex"` etc. using the file name of `input.file_path`; `Glob`/`Grep` → `"Searched: <pattern>"`; other → tool name); `result` → session + final (`ok = !is_error`, cost `total_cost_usd`) and, for each `permission_denials` entry, a status `"Blocked: <tool_name>"`; if no `text_delta` was seen during the turn, the `result.result` text is emitted as text before final. Non-JSON lines and unknown types → `[]`.
  - `class CodexParser { push(line: string): ParsedEvent[] }` — `thread.started` → session; `item.completed` `agent_message` → text (with a blank line between messages); `item.started` `command_execution` → tool `"Ran: <command, outer shell wrapper stripped, max 80 chars>"`; `item.completed` `file_change` → tool `"Edited <file names>"`; `error` → error; `turn.failed` → error + final(false); `turn.completed` → final(true, null). Non-JSON/unknown → `[]`.
  - `buildPrompt(ctx: { root: string; mainFile: string | null; req: ChatRequest; compile: CompileResult | null }): string` — exactly the template in the design, diagnostics capped at 10 as `file:line: message`, selection capped at 4000 chars.
  - `QUICK_ACTIONS: { id: 'fix' | 'onepage' | 'tighten' | 'proofread'; label: string; message: string }[]` — labels `Fix errors`, `Fit to one page`, `Tighten bullets`, `Proofread`; messages verbatim from the design.
  - `takeSnapshot(root: string): Promise<{ id: string; skippedLarge: string[] }>`, `diffSnapshot(root, id): Promise<{ changed: string[]; created: string[]; deleted: string[] }>`, `restoreSnapshot(root, id, trashFn): Promise<{ restored: string[]; trashed: string[] }>` (takes a fresh snapshot first), `pruneSnapshots(root, keep = 30)`. Manifest `manifest.json` = `{ root, createdAt, files: { [rel]: { size, mtimeMs, sha1 } } }`. Exclusions and 20 MB cap per the design.
  - `class AgentRunner extends EventEmitter` (event `'event'` → `AgentEvent`)
    - `constructor(deps: { getRoot(): string | null; getMainFile(): string | null; getCli(id: ProviderId): CliStatus | undefined; getModel(id): string; latestCompile(): CompileResult | null; trashFn(abs: string): Promise<void>; spawn?: typeof spawnCli })`
    - `send(req: ChatRequest): Promise<{ turnId: string }>` — one turn at a time (rejects `Error('A reply is still running')`); edit mode snapshots first; spawns with cwd = root, writes the prompt to stdin and closes it; splits stdout by lines into the provider parser; emits `start`, `text`, `tool`, `status`, `error`, then `done` (with `changedFiles` = changed + created + deleted from `diffSnapshot`, `snapshotId` only when something changed, `stopped`); a non-zero exit with no `final` → `error` with the last 1500 chars of stderr plus the hint `Run "<cli>" once in a terminal to sign in or see the full error.`; sessions stored per `root|provider` and reused via `--resume`/`resume`.
    - `stop(): Promise<void>` — `killTree`, then `done` with `stopped: true`.
    - `newChat(): void` — forget sessions for the current root.
    - `undo(snapshotId): Promise<{ restored: string[]; trashed: string[] }>`.

- [ ] **Step 1: Write failing tests:**
  - `claude.test.ts`: fixture → session `11111111-2222-3333-4444-555555555555`; tool labels include `"Edited a.tex"`; concatenated text equals the final reply `I changed "Hello world" to "Hi there" on line 3 of \`a.tex\`.`; one `final` with `ok: true`; `ignores non-JSON lines` (`'Warning: something'`, `''`, `'{bad'` → `[]`); error fixture → status `Blocked: Bash` and `final.ok === false`; `claudeArgs` for ask mode contains no `acceptEdits` and has `--resume` when a session is given.
  - `codex.test.ts`: fixture → session `01aaaaaa-bbbb-7ccc-dddd-eeeeeeeeeeee`; text contains `Changed “Hello world” to “Hi there” in a.tex.`; a tool label starting `Ran: Get-Content`; `final.ok === true`; error fixture → two errors and `final.ok === false`; `codexArgs` resume form is `['exec','resume','--json','--skip-git-repo-check','-c','sandbox_mode=read-only', '<id>', '-']` for ask mode.
  - `prompt.test.ts`: includes folder, main file, `Errors:` lines from diagnostics (max 10), the Ask-mode sentence only in ask mode, and ends with `User request: <message>`.
  - `snapshot.test.ts` (temp dir + `TEXPANE_DATA_DIR`): modify one file, create one, delete one → diff reports each; `restoreSnapshot` restores the modified and deleted, trashes the created (fake trashFn records it); a 21 MB file appears in `skippedLarge`; prune keeps 30.
  - `runner.test.ts` with a fake `spawn` that returns a child process built from `node -e` scripts printing a fixture file: emits `start … done` in order; edit mode returns `changedFiles` when the fake script edits a file; `reports a failed exit` (script writes `not logged in` to stderr, exits 1) → `error` containing `not logged in` and `done.ok === false`; a second `send` while running rejects; `stop()` → `done.stopped === true`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx vitest run test/main/agents` → PASS.
- [ ] **Step 5:** Commit `feat: Claude and Codex runners with snapshots and undo`.

---

### Task 5: Templates

**Files:** Create `src/main/templates/{classic,modern,compact,cover-letter}.tex`, `src/main/templates/index.ts`. Test `test/main/templates.test.ts`.

**Interfaces:**
- Produces: `TEMPLATES: (TemplateInfo & { body: string })[]` (bodies imported with Vite `?raw`), `listTemplates(): TemplateInfo[]`, `templateBody(id: string): string` (throws on unknown id). Ids `classic`, `modern`, `compact`, `cover-letter`; default file names `resume.tex`, `resume.tex`, `resume.tex`, `cover-letter.tex`.

Rules for each template: original content written for this project (no copying of existing published templates); pdflatex; only `geometry, titlesec, enumitem, hyperref, xcolor, tabularx, fontenc, inputenc, lmodern, microtype, parskip` as needed; placeholder person "Alex Morgan" with fictional employers and schools; second line is `% texpane: resume` for the three resumes; comments only where a user would edit (sections, colors, margins); compiles to exactly one page with no errors.

- [ ] **Step 1:** Test: every template body contains `\documentclass`; the three resumes contain `% texpane: resume`; with `describe.skipIf(!hasTex)`, each compiles via `compileTex` to `ok` with `pages === 1` and zero error diagnostics.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Write templates and index. **Step 4:** Run → PASS. Render page 1 of each PDF to PNG (`pdftoppm` from MiKTeX if present, else skip) and look at it for obvious layout faults.
- [ ] **Step 5:** Commit `feat: resume and cover letter templates`.

---

### Task 6: Renderer UI

**Files:** Create `src/renderer/index.html` (CSP from Global Constraints), `src/renderer/src/{main.tsx,App.tsx,api.ts,styles.css}`, `src/renderer/src/components/{Toolbar,FileTree,EditorPane,PreviewPane,ChatPanel,StatusBar,ProblemsList,Welcome,NewResumeDialog,SettingsDialog,SplitPane}.tsx`, `src/renderer/src/editor/latex.ts` (CodeMirror setup), `src/renderer/src/pdf/render.ts` (pdf.js setup). Test `test/renderer/*.test.ts` (vitest `jsdom` environment) for pure logic only.

**Interfaces:**
- Consumes: `window.texpane: TexPaneApi` and all types from `src/shared/api.ts`; `QUICK_ACTIONS` labels/messages are duplicated as a renderer constant `QUICK_ACTIONS` in `ChatPanel.tsx` (ids and labels identical to Task 4; the message text is sent as-is).
- Produces: the UI. Pure helpers (tested): `src/renderer/src/logic.ts` with
  - `pageBadge(pages: number | null, mainFile: string | null, isResumeMarked: boolean): 'none' | 'ok' | 'warn'` — warn when pages > 1 and (main file name matches `/resume|cv/i` or marked); ok when pages ≥ 1; none when null.
  - `conflictAction(dirty: boolean, diskText: string, bufferText: string): 'ignore' | 'reload' | 'ask'` — equal → ignore; not dirty → reload; dirty → ask.
  - `chatReducer(state: ChatState, e: AgentEvent): ChatState` where `ChatState = { busy: boolean; turnId: string | null; mode: ChatMode | null; messages: ChatMessage[] }`, `ChatMessage = { role: 'user' | 'assistant'; text: string; tools: string[]; errors: string[]; changedFiles: string[]; snapshotId: string | null; skippedLarge: string[]; stopped: boolean }` — `start` sets busy and pushes an empty assistant message; `text` appends; `tool`/`status` push to tools; `error` to errors; `done` clears busy and fills the change fields.

Behaviour (from the design; the implementer chooses component internals):
- Layout: toolbar on top; panes left→right: FileTree (toggle Ctrl+B), EditorPane (+ ProblemsList below, collapsible), PreviewPane, ChatPanel (toggle Ctrl+L); drag handles between panes, sizes saved via `updateSettings({ panes })`; StatusBar at the bottom.
- Toolbar: Open Folder (Ctrl+O), recent folders menu, New Resume, Compile (Ctrl+Enter), Export PDF (Ctrl+E), engine select (Auto/pdflatex/xelatex/lualatex), Settings.
- Welcome screen when no folder: Open Folder, New Resume, recent list, TeX status line (found → "MiKTeX 25.x" style text; missing → message plus links to `https://miktex.org/download` and `https://tug.org/texlive/`).
- FileTree: lazy expand, icons by kind, main file marked with a coral dot; context menu New File, New Folder, Rename (inline), Delete (to Recycle Bin), Set as main; refreshes on `onFsChange`. Clicking a binary-looking file (`.pdf .png .jpg .jpeg .gif .ttf .otf .zip`) shows "This file can't be edited here" instead of opening it.
- EditorPane: one CodeMirror view; per-file `EditorState` cache to keep undo history; stex mode; dark theme matching the palette; line numbers, active line, bracket matching, search (Ctrl+F), soft wrap per settings; autosave 500 ms after last change and on file switch and window blur; Ctrl+S saves now; diagnostics for the open file from the latest compile via `@codemirror/lint` `setDiagnostics`; read-only (`EditorState.readOnly` via a compartment) with a banner "<Claude|Codex> is editing… [Stop]" while an edit-mode turn runs; `onFsChange` for the open file → read disk → `conflictAction` → reload / "Changed on disk: Reload · Keep mine" bar.
- PreviewPane: renders `lastGood.pdf` with pdfjs-dist (worker via `?url` import); all pages as canvases at devicePixelRatio; new document rendered off-screen then swapped, scrollTop kept; zoom Fit width / − / + (persist in component state); overlay badge "Compile failed · N errors" when latest is not ok; spinner dot in the header while compiling (`onCompileStart`).
- ChatPanel: header with provider tabs (Claude / Codex), each showing a green dot + version or a grey dot + "Not installed · Install" link (opens `INSTALL_URLS` via `openExternal`, URLs duplicated as a renderer constant), Re-check button; Edit/Ask toggle; New chat button; quick action chips; message list (assistant text rendered as plain text with `white-space: pre-wrap`, tool lines muted, errors red); after a turn with changes: "Changed: a.tex, b.tex [Undo]" (Undo → `undoTurn`, then the editor reloads); note line when `skippedLarge` is non-empty; textarea (Enter sends, Shift+Enter newline) disabled when the selected provider is not installed or no folder is open; Stop button while busy. Context for `sendChat` comes from the editor (open file, cursor line, selection) via a ref; the editor flushes any pending autosave before the message is sent.
- StatusBar: engine used, last compile time (`0.9 s`), page badge per `pageBadge`, TeX distribution, main file name.
- SettingsDialog: model override text fields for Claude and Codex, soft wrap toggle.
- NewResumeDialog: template list (`listTemplates`), target = current folder or "Choose folder…" (`openFolderDialog`), file name (default from template, `.tex` enforced, refuses existing names); creates via `createFromTemplate`, opens it, sets it as main.

- [ ] **Step 1:** Tests for `pageBadge`, `conflictAction`, `chatReducer` (a full `start→text→text→tool→done` sequence produces one assistant message with joined text, one tool, changed files and `busy: false`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement logic and components. **Step 4:** Tests PASS; `npm run typecheck` and `npm run build` clean.
- [ ] **Step 5:** Commit `feat: editor, live preview, file tree and assistant chat UI`.

---

### Task 7: Wiring and end-to-end check

**Files:** Modify `src/main/index.ts`, `src/preload/index.ts`. Create `test/e2e/app.spec.ts`, `playwright.config.ts`, fixture folder `test/fixtures/e2e/resume/resume.tex` (copy of the classic template).

**Interfaces:** Consumes everything above; implements `TexPaneApi` over `ipcMain.handle` / `ipcRenderer.invoke` and pushes the four events with `webContents.send`.

Main-process glue rules:
- One `Workspace`, one `CompileService`, one `AgentRunner`, one `SettingsStore` (`userData/settings.json`).
- Opening a folder: close the old workspace, open the new one with `mainFileByFolder[root]`, start watching, `addRecent`, save `lastFolder`, then `compileService.now()`. On start-up reopen `lastFolder` if it still exists.
- Workspace `'change'` events → renderer `fsChange` and `compileService.request()` when the path ends in `.tex .cls .sty .bib` or an image extension.
- `writeFile` → `compileService.request()`.
- `exportPdf` → save dialog (default `<main>.pdf` beside the main file) → write `lastGood().pdf`.
- `app.on('before-quit')` → `runner.stop()`, workspace close.
- Window: 1500×920, min 1000×640, `backgroundColor: '#262626'`, menu bar hidden (`autoHideMenuBar`), title `TexPane - <folder name>`.
- Environment variable `TEXPANE_OPEN` (absolute folder) opens that folder on start-up (used by e2e).

- [ ] **Step 1:** Write `test/e2e/app.spec.ts` (Playwright `_electron.launch({ args: ['.'], env: { TEXPANE_OPEN: <temp copy of fixture>, TEXPANE_DATA_DIR: <temp> } })`): the file tree shows `resume.tex`; the status bar shows `1 page` within 30 s; typing `\badcommand` into the editor makes the Problems list show `Undefined control sequence` within 30 s; the chat header shows `Claude` and `Codex` with a status; save a screenshot to `docs/screenshot.png`.
- [ ] **Step 2:** `npm run build && npx playwright test` → FAIL before wiring.
- [ ] **Step 3:** Implement preload and main wiring.
- [ ] **Step 4:** `npm run build && npx playwright test` → PASS; then run `npm run dev`, open the fixture folder, send one Ask-mode message to each installed CLI and one Edit-mode "Fix errors" after breaking a line; check the preview updates and Undo restores the file.
- [ ] **Step 5:** Commit `feat: wire main process, preload and UI` and `test: end-to-end smoke test`.

---

### Task 8: Package, document, publish

**Files:** Create `electron-builder.yml`, `build/icon.ico` + `build/icon.png` (monogram "Tx" in coral on `#262626`, drawn by `scripts/make-icon.py` with Pillow), `README.md`, `LICENSE` (MIT), `.github/workflows/ci.yml`.

- `electron-builder.yml`: appId `io.github.rocast560.texpane`, productName `TexPane`, `win.target: [nsis, portable]`, `nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true }`, files `out/**`, artifact names `TexPane-Setup-${version}.exe` and `TexPane-${version}-portable.exe`.
- CI: `windows-latest`, Node 24, `npm ci`, `npm run typecheck`, `npm test` (TeX-dependent tests skip themselves).
- README: what it is, screenshot, requirements (Windows 10/11, MiKTeX or TeX Live, optional Claude Code / Codex CLI signed in), install from Releases (SmartScreen note: unsigned → More info → Run anyway), features, keyboard shortcuts, how the assistant edits files and how Undo works, privacy note (document text is sent to the provider of the CLI you choose), development commands, license.

- [ ] **Step 1:** `npm run dist` → both exes in `dist/`; install the NSIS build, launch it from the Start Menu, open a folder, confirm a compile.
- [ ] **Step 2:** Commit `chore: packaging, CI and README`.
- [ ] **Step 3:** `gh repo create rocast560/texpane --public --source . --description "LaTeX editor for Windows with a live PDF preview and a Claude Code / Codex chat sidebar" --push`.
- [ ] **Step 4:** `gh release create v0.1.0 dist/TexPane-Setup-0.1.0.exe dist/TexPane-0.1.0-portable.exe --title "TexPane 0.1.0" --notes-file <notes>`; check the CI run passes (`gh run watch`).
