# TexPane design

Date: 2026-12-01. Status: approved.

## Intent

A Windows desktop app for writing LaTeX, mainly resumes and cover letters. You open a folder, edit `.tex` files, and see the compiled PDF update beside the editor as you type. A chat sidebar connects to the Claude Code CLI or the Codex CLI, if either is installed, so the assistant can fix errors and improve the document by editing the files directly. The app shows which assistants are installed.

The code lives in a public GitHub repo (`rocast560/texpane`, MIT) with a Windows installer on GitHub Releases.

## Goals

1. Open any folder (native folder picker), browse it as a file tree, create, rename and delete files and folders. Deletes go to the Recycle Bin.
2. Edit LaTeX with syntax highlighting, autosave and error markers on the right lines.
3. Live preview: a real PDF compiled by the installed TeX distribution about a second after typing stops, scroll position kept across refreshes, page count shown, with an amber warning when a resume runs past one page.
4. Detect Claude Code and Codex (installed or not, version) and show it in the app. A Re-check button runs detection again.
5. A chat sidebar that runs the chosen CLI inside the open folder, streams its reply, continues the same conversation across messages, and can be stopped.
6. Every assistant turn can be undone with one click: the app snapshots the folder's text files before the turn and restores them on request.
7. Quick actions for resumes: Fix errors, Fit to one page, Tighten bullets, Proofread.
8. New Resume: create a document from one of three original templates.
9. Export PDF to a chosen path.

## Non-goals

- Collaboration, cloud sync, accounts.
- Bundling a TeX distribution. The app uses MiKTeX or TeX Live if installed and explains how to install one if not.
- macOS and Linux builds (Electron would allow them later).
- A built-in LLM client or API keys. The assistants are the user's own CLIs, signed in by the user.
- Bibliography-heavy academic workflows beyond a basic bibtex/biber pass.

## Anti-goals (failure even if it works)

- Losing any of the user's text: from autosave races, from an assistant edit, from a delete, or from a reload overwriting unsaved typing.
- The assistant changing files outside the open folder.
- A preview that flickers or jumps back to page 1 on every keystroke.
- Build files (`.aux`, `.log`, `.synctex.gz`) piling up in the user's resume folder.

## Environment facts (checked 2026-12-01 on the target machine)

- MiKTeX with `pdflatex`, `xelatex`, `lualatex`, `latexmk` on PATH. `latexmk` needs Perl, which is not on every machine, so the app calls the engines directly.
- MiKTeX engines accept `-enable-installer` (install missing packages without a dialog), `-interaction=nonstopmode`, `-file-line-error`, `-synctex=1`, `-output-directory=DIR`.
- Claude Code 2.1.334 at `~/.local/bin/claude.exe` (native exe). Codex 0.172.0 at `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` (native exe). Either can also be an npm `.cmd` shim on other machines.
- Node 24, npm 11, `gh` signed in.

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| Electron + real TeX engine + pdf.js preview | Exact output, supports any class or package resumes use; preview lags typing by about a second; needs MiKTeX or TeX Live | **Chosen** |
| JavaScript LaTeX renderer (latex.js or KaTeX) | Instant preview, no TeX install; breaks on custom resume classes, icon fonts, fontspec and most templates | Rejected: resumes are the main use |
| VS Code extension (like LaTeX Workshop) | Reuses an editor; not a standalone app, which is what was asked for | Rejected |
| Tauri (Rust) instead of Electron | Smaller installer; more work for process streaming and the PDF viewer; the user's recent desktop apps are Electron | Rejected |

## Architecture

Electron app built with electron-vite, TypeScript everywhere, React for the renderer.

```
main process
  settings      JSON file in userData (recent folders, main file per folder, engine per folder, provider, panel sizes)
  workspace     open folder, list tree, read/write/create/rename/trash, watch for outside changes
  tex           detect engines, pick engine, compile with cancel + reruns, parse the log
  agents        detect CLIs, run Claude or Codex, normalize their JSON events, build prompts, snapshots/undo
  ipc           one handler per API call; events pushed to the renderer
preload         contextBridge exposes window.texpane (typed, no Node in the renderer)
renderer        React UI: toolbar, file tree, editor (CodeMirror 6), preview (pdf.js), chat, status bar
```

Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on the window, a strict CSP. Every path from the renderer is resolved against the open folder and refused if it falls outside it.

### Workspace and files

- Open Folder uses `dialog.showOpenDialog({ properties: ['openDirectory'] })`. Recent folders (last 10) appear in a menu and on the welcome screen.
- The tree hides `.git`, `node_modules` and TeX build files; shows everything else. Folders are lazy-loaded on expand.
- Delete uses `shell.trashItem`.
- File watcher (chokidar) reports changes made outside the app. If the changed file is open and the editor has no unsaved changes, it reloads silently. If it has unsaved changes, the editor shows a bar: "Changed on disk: Reload / Keep mine".
- Main file: per folder, the user can right-click a `.tex` file and choose Set as main. Default: the open `.tex` file if it contains `\documentclass`, else the first `.tex` file in the folder root that does.

### Editor

- CodeMirror 6 with the `stex` legacy mode, line numbers, bracket matching, search, soft wrap toggle.
- Autosave 500 ms after typing stops, and on file switch, window blur and quit. Writes are atomic (write temp file, rename).
- Compile errors and warnings appear as CodeMirror diagnostics and in a Problems list under the editor; clicking one opens the file at that line.
- Each open file keeps its own undo history while the app runs.

### Compile and preview

- Engine choice, in order: a `% !TEX program = xelatex` magic comment on the main file's first lines; `\usepackage{fontspec}` or `\usepackage{unicode-math}` means xelatex; otherwise pdflatex. The user can override it per folder.
- Command: `<engine> -enable-installer -interaction=nonstopmode -halt-on-error -file-line-error -synctex=1 -output-directory=<build dir> <main.tex>`, run with the main file's folder as the working directory. (The `-enable-installer` flag is MiKTeX-only; detection records the distribution and only adds it for MiKTeX.)
- Build dir: `%LOCALAPPDATA%\TexPane\build\<hash of folder path>`, so build files never land in the user's folder. Subfolders used by `\include` are mirrored there before the run.
- Reruns: if the log says `Rerun to get`, or `Label(s) may have changed`, run again, up to 3 runs. If the `.aux` has `\bibdata` run `bibtex`; if a `.bcf` exists run `biber`; then rerun.
- A new compile request cancels the running one (kill the process tree). Compiles time out after 60 s.
- Output to the renderer: success flag, PDF bytes, page count, duration, list of diagnostics `{ file, line, severity, message }`.
- Preview renders with pdf.js (pdfjs-dist, worker bundled). New pages render off-screen and swap in, keeping the scroll position. Zoom: fit width, and +/- steps. If a compile fails, the last good PDF stays visible with a red "Compile failed, N errors" badge.
- Status bar: engine, compile time, page count badge (amber over 1 page when the document class or folder looks like a resume, otherwise neutral).
- Export PDF: save dialog defaulting to `<main name>.pdf` next to the main file; copies the last good PDF.

### Assistants

Detection (main process, at startup and on Re-check):
- Look up `claude` and `codex` with `where.exe`, then the known install paths (`~/.local/bin/claude.exe`, `%APPDATA%\npm\claude.cmd`, `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`, `%APPDATA%\npm\codex.cmd`). Run `--version` with a 10 s timeout.
- Result per CLI: `{ installed, path, version, error? }`. The chat header shows each with a green or grey dot and its version; a missing one links to its install page.
- The PATH used is refreshed from the registry (user + machine `Path`) so a CLI installed after login is still found.

Running a turn:
- All user text goes in through stdin, never through command-line arguments, so quoting never breaks. A `.cmd` shim is spawned with `shell: true` and only fixed, safe arguments.
- Working directory: the open folder.
- Two modes, a toggle in the chat: **Edit** (the assistant may change files) and **Ask** (read-only).
- Claude: `claude -p --output-format stream-json --verbose --include-partial-messages` plus, in Edit mode, `--permission-mode acceptEdits --allowedTools "Read,Edit,Write,Glob,Grep"`, in Ask mode `--allowedTools "Read,Glob,Grep"`. Continue with `--resume <session_id>` taken from the `system/init` or `result` event.
- Codex: `codex exec --json --skip-git-repo-check -c sandbox_mode=<workspace-write|read-only> -` for the first turn and `codex exec resume --json --skip-git-repo-check -c sandbox_mode=<mode> <thread_id> -` after. The thread id comes from the `thread.started` event.
- Optional model override per provider in Settings (passed as `--model` / `-m`).
- Both event streams are normalized to one shape for the UI: `text` (streamed assistant text), `tool` (a short label such as "Edited resume.tex" or "Ran: Get-Content a.tex"), `status`, `error`, `done` (with session id, cost if given). Unknown events are ignored.
- Stop kills the process tree. Closing the app kills any running turn.
- If the CLI exits with an error (for example not signed in), the chat shows the stderr tail and a hint to run the CLI once in a terminal.

Prompt the app sends (built in the main process):
```
You are helping edit a LaTeX document in this folder: <folder>
Main file: <relative path>. Open file: <relative path>, cursor at line <n>.
<if selection> Selected text (lines a-b): <text>
Latest compile: <ok|failed>, <pages> page(s). Errors: <up to 10 diagnostics>
The app recompiles automatically after every change. Do not run LaTeX yourself and do not create build files.
Keep edits small and keep the user's content and formatting unless asked.
<Ask mode> Do not change any files; answer only.

User request: <message>
```

Quick actions send fixed requests: "Fix the compile errors", "Make the resume fit on one page without dropping content: tighten spacing and wording first", "Tighten the bullet points: strong verbs, numbers where present, no filler", "Proofread for spelling, grammar and consistency; fix only clear mistakes".

Undo:
- Before each Edit-mode turn: copy every file under the folder (except `.git`, `node_modules`, TeX build files and files over 20 MB) to `%LOCALAPPDATA%\TexPane\snapshots\<folder hash>\<timestamp>\`, plus a manifest listing all file paths present with size and mtime (so new files can be detected).
- After the turn: diff against the snapshot; the chat shows "Changed: resume.tex, cover.tex" with an Undo button.
- Undo restores changed files from the snapshot and moves files the assistant created to the Recycle Bin. Before restoring, the current state is itself snapshotted, so Undo can be undone from the snapshots folder if needed.
- Keep the last 30 snapshots per folder.
- The editor is read-only while an Edit-mode turn runs ("Claude is editing… Stop"), and reloads changed files when it ends.

### Templates

Three original templates written for this project, each compiling to one page with pdflatex and only common packages (geometry, titlesec, enumitem, hyperref, xcolor, tabularx, fontenc, lmodern or similar):
- **Classic**: single column, centered header, ruled section headings.
- **Modern**: accent color, left-aligned name, two-column header details.
- **Compact**: dense layout for long experience, small margins.
Plus a matching **Cover letter**. New Resume asks for template, folder (current or a new one) and file name.

### Look

Minimal dark theme: background `#262626`, panels `#2e2e2e`, text `#d1d1d1`, accent coral `#ff6c52`, Bahnschrift for UI text with Segoe UI fallback, Cascadia Mono / Consolas for the editor. Resizable panes (tree, editor, preview, chat), sizes remembered. Chat panel toggles with Ctrl+L, tree with Ctrl+B. Keyboard: Ctrl+O open folder, Ctrl+S save now, Ctrl+Enter compile now, Ctrl+E export PDF.

## Testing

- Unit (vitest): log parser on real MiKTeX logs; engine selection; Claude and Codex event normalizers on captured, sanitized streams; prompt builder; snapshot/diff/restore on a temp folder; path containment checks; settings load/save.
- Integration: compile each template with the real engine and check one page and no errors (skipped when no TeX engine is found).
- End to end: launch the built app with Playwright's Electron driver, open a fixture folder, wait for the preview, check the page count, type an error, check the diagnostic appears; screenshot for the README.

## Packaging and release

- electron-builder, NSIS installer (per-user, no admin) and a portable exe. Unsigned; the README explains the SmartScreen prompt.
- GitHub Actions on `windows-latest`: install, typecheck, unit tests on every push.
- Release v0.1.0 created with `gh release create`, installer attached.

## Decisions settled after the builder review

These were open after the first draft; each is the designer's call.

1. **Staying inside the folder.** The CLIs enforce it: Claude's `acceptEdits` mode auto-approves edits only inside its working directory (anything else would need an approval, which `-p` mode denies), and Codex's `workspace-write` sandbox allows writes only to the working directory and temp. The prompt also says to stay in the folder. The app does not try to police paths itself; the README states the limit.
2. **No approvals in headless runs.** Claude `-p` denies any tool outside `--allowedTools` and reports it in `permission_denials` on the result event; the chat shows "Blocked: <tool>". Codex `exec` never asks; commands run in the sandbox and failures go back to the model. Codex running shell commands (as in the captured stream) is fine.
3. **Snapshot scope.** Before a turn the editor saves every dirty buffer, then the snapshot copies every file in the folder except `.git`, `node_modules`, TeX build files and files over 20 MB. If any file was skipped for size, the chat says so. The editor is read-only during an Edit-mode turn; Stop ends the turn partway and leaves the snapshot in place so Undo still works.
4. **Resume warning and paths.** The page badge turns amber when pages > 1 and the main file name contains `resume` or `cv` (any case) or the file contains the template marker `% texpane: resume`. Paths: the engine runs with the main file's folder as working directory, so `\input`, `\includegraphics`, `\bibliography` and fontspec `Path=` all resolve as usual; only output goes to the build dir. Subfolders are mirrored as empty folders in the build dir so `\include{sub/x}` can write its `.aux`. `bibtex` runs in the build dir with `BIBINPUTS` and `BSTINPUTS` set to the source folder; `biber` gets `--input-directory <source folder>`.
5. **Main file location.** It must be inside the open folder (enforced like every other path). It may be in a subfolder; its own folder becomes the working directory.
6. **Compiles during a turn.** Autosave and the file watcher both feed the same debounced compile queue. During an assistant turn the watcher's changes trigger compiles too, so the preview updates live while the assistant edits; one more compile runs when the turn ends. The prompt includes the most recent compile result at send time.
7. **Distribution.** Per-user NSIS installer plus a portable exe, no auto-updater in v0.1.0. CI runs typecheck and unit tests only; the release is built locally and uploaded with `gh`. The name is TexPane; the icon is a simple monogram.

## Left to the builder

- Exact component structure inside the renderer, state management (React state + context is enough).
- Icon design (simple monogram is fine).
- Exact template typography.
