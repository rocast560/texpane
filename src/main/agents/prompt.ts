import type { ChatRequest, CompileResult } from '../../shared/api';

export { QUICK_ACTIONS } from '../../shared/api';

const MAX_DIAGNOSTICS = 10;
const MAX_SELECTION = 4000;

export function buildPrompt(ctx: {
  root: string;
  mainFile: string | null;
  req: ChatRequest;
  compile: CompileResult | null;
}): string {
  const { root, mainFile, req, compile } = ctx;
  const lines: string[] = [];
  lines.push(`You are helping edit a LaTeX document in this folder: ${root}`);

  let where = `Main file: ${mainFile ?? 'not set'}.`;
  if (req.openFile) {
    where += ` Open file: ${req.openFile}`;
    where += req.cursorLine != null ? `, cursor at line ${req.cursorLine}.` : '.';
  }
  lines.push(where);

  if (req.selection) {
    const text = req.selection.text.slice(0, MAX_SELECTION);
    lines.push(`Selected text (lines ${req.selection.fromLine}-${req.selection.toLine}): ${text}`);
  }

  if (compile) {
    lines.push(`Latest compile: ${compile.ok ? 'ok' : 'failed'}, ${compile.pages ?? 0} page(s).`);
    const errors = compile.diagnostics.filter((d) => d.severity === 'error').slice(0, MAX_DIAGNOSTICS);
    if (errors.length > 0) {
      lines.push('Errors:');
      for (const d of errors) {
        lines.push(`${d.file ?? '?'}${d.line != null ? `:${d.line}` : ''}: ${d.message}`);
      }
    }
  } else {
    lines.push('Latest compile: none yet.');
  }

  lines.push('The app recompiles automatically after every change. Do not run LaTeX yourself and do not create build files.');
  lines.push("Keep edits small and keep the user's content and formatting unless asked.");
  if (req.mode === 'ask') lines.push('Do not change any files; answer only.');
  lines.push('');
  lines.push(`User request: ${req.message}`);
  return lines.join('\n');
}
