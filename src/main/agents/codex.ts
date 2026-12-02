import type { ChatMode } from '../../shared/api';
import type { ParsedEvent } from './claude';

export function codexArgs(o: { mode: ChatMode; sessionId: string | null; model: string }): string[] {
  const sandbox = `sandbox_mode=${o.mode === 'edit' ? 'workspace-write' : 'read-only'}`;
  const model = o.model ? ['-m', o.model] : [];
  const head = o.sessionId ? ['exec', 'resume'] : ['exec'];
  const tail = o.sessionId ? [o.sessionId, '-'] : ['-'];
  return [...head, '--json', '--skip-git-repo-check', '-c', sandbox, ...model, ...tail];
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

/** Drops the PowerShell/cmd wrapper Codex puts around commands on Windows. */
function shortCommand(cmd: string): string {
  let c = cmd.trim();
  const m = /^"?[^"]*?(?:powershell|pwsh|cmd)(?:\.exe)?"?\s+(?:-\w+\s+)*?(?:-Command|-c|\/c)\s+(.*)$/is.exec(c);
  if (m) c = m[1].trim();
  if (c.length >= 2 && (c[0] === "'" || c[0] === '"') && c.endsWith(c[0])) c = c.slice(1, -1);
  c = c.replace(/\s+/g, ' ');
  return c.length > 80 ? c.slice(0, 79) + '…' : c;
}

/** Turns `codex exec --json` lines into normalized events. One instance per turn. */
export class CodexParser {
  private messages = 0;

  push(line: string): ParsedEvent[] {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return [];
    let msg: any;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return [];
    }
    if (!msg || typeof msg !== 'object') return [];

    switch (msg.type) {
      case 'thread.started':
        return typeof msg.thread_id === 'string' ? [{ kind: 'session', id: msg.thread_id }] : [];
      case 'item.completed': {
        const item = msg.item;
        if (item?.type === 'agent_message' && typeof item.text === 'string') {
          const text = (this.messages++ > 0 ? '\n\n' : '') + item.text;
          return [{ kind: 'text', text }];
        }
        if (item?.type === 'file_change' && Array.isArray(item.changes)) {
          const names = item.changes
            .map((c: any) => (typeof c?.path === 'string' ? baseName(c.path) : ''))
            .filter(Boolean);
          return [{ kind: 'tool', label: `Edited ${names.join(', ')}`.trim() }];
        }
        return [];
      }
      case 'item.started':
        if (msg.item?.type === 'command_execution' && typeof msg.item.command === 'string') {
          return [{ kind: 'tool', label: `Ran: ${shortCommand(msg.item.command)}` }];
        }
        return [];
      case 'error':
        return [{ kind: 'error', message: String(msg.message ?? 'Unknown error') }];
      case 'turn.failed':
        return [
          { kind: 'error', message: String(msg.error?.message ?? 'The turn failed') },
          { kind: 'final', ok: false, costUsd: null },
        ];
      case 'turn.completed':
        return [{ kind: 'final', ok: true, costUsd: null }];
      default:
        return [];
    }
  }
}
