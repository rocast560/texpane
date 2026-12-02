# TexPane

A LaTeX editor for Windows with a live PDF preview and a chat sidebar that can hand your document to **Claude Code** or **Codex** to fix things for you. Built for resumes and cover letters, works for any LaTeX document.

![TexPane](docs/screenshot.png)

## What it does

- **Open any folder.** Browse it as a file tree; create, rename and delete files (deletes go to the Recycle Bin).
- **Live preview.** Type and the real PDF recompiles about a second later, using the TeX distribution you already have. Scroll position stays put between refreshes.
- **Errors where they happen.** Compile errors and warnings are marked on their lines and listed under the editor; click one to jump to it.
- **One-page check.** The status bar shows the page count and turns amber when a resume spills onto a second page.
- **Assistant sidebar.** TexPane shows whether Claude Code and Codex are installed (and which version). Pick one and ask it anything about the document. It sees the open file, your selection and the latest compile errors, and in **Edit** mode it changes the files directly, so the preview updates as it works. **Ask** mode is read-only.
- **Quick actions.** Fix errors, Fit to one page, Tighten bullets, Proofread.
- **Undo any assistant turn.** Before each Edit-mode reply, TexPane copies the folder; one click puts every file back.
- **Templates.** New Resume offers Classic, Modern, Compact and a matching Cover letter.
- **Export PDF** wherever you like.

## Requirements

- Windows 10 or 11.
- A TeX distribution: [MiKTeX](https://miktex.org/download) (recommended; installs missing packages on the fly) or [TeX Live](https://tug.org/texlive/).
- Optional, for the assistant sidebar, at least one of:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) (`claude`), signed in.
  - [Codex CLI](https://developers.openai.com/codex/cli) (`codex`), signed in.

  Run the CLI once in a terminal to sign in. TexPane uses your own installation and account; it has no API keys of its own.

## Install

Download `TexPane-Setup-<version>.exe` (installer) or `TexPane-<version>-portable.exe` from [Releases](https://github.com/rocast560/texpane/releases).

The builds are not code-signed, so Windows SmartScreen may warn on first launch: choose **More info → Run anyway**.

## Keyboard

| Keys | Action |
|---|---|
| Ctrl+O | Open folder |
| Ctrl+S | Save now (autosave is always on) |
| Ctrl+Enter | Compile now |
| Ctrl+E | Export PDF |
| Ctrl+B | Show or hide the file tree |
| Ctrl+L | Show or hide the assistant |
| Ctrl+F | Find in file |

## How the assistant works

TexPane runs the CLI you pick inside the open folder, sends your message on standard input, and streams the reply.

- **Claude Code** runs as `claude -p --output-format stream-json`. In Edit mode it may use only the Read, Edit, Write, Glob and Grep tools with edits auto-accepted; in Ask mode only Read, Glob and Grep.
- **Codex** runs as `codex exec --json` with the `workspace-write` sandbox in Edit mode and `read-only` in Ask mode.

Both keep their conversation between messages until you press **New chat**.

Both CLIs limit file edits to the working folder. TexPane relies on that limit and tells the assistant to stay in the folder, but it does not check paths itself. Snapshots for Undo live in `%LOCALAPPDATA%\TexPane\snapshots` (the last 30 per folder). Files over 20 MB are not copied; the chat tells you if any were skipped.

**Privacy:** when you send a message, the CLI you chose sends your document text to its provider (Anthropic for Claude Code, OpenAI for Codex), under your account's terms. Nothing is sent until you press Send.

## Where files go

- Build files (`.aux`, `.log`, …) go to `%LOCALAPPDATA%\TexPane\build`, never into your folder.
- Settings: `%APPDATA%\TexPane\settings.json`.

## Development

```bash
npm install
npm run dev        # run with hot reload
npm test           # unit tests (TeX tests skip themselves without a TeX engine)
npm run typecheck
npm run build && npm run e2e   # end-to-end test with Playwright
npm run dist       # installer + portable exe in dist/
```

Stack: Electron, electron-vite, React, TypeScript, CodeMirror 6, pdf.js, chokidar. Design notes are in [docs/design.md](docs/design.md).

## License

[MIT](LICENSE)
