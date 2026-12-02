import type { ChatMode } from '../../shared/api';

export type ParsedEvent =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; label: string }
  | { kind: 'status'; text: string }
  | { kind: 'error'; message: string }
  | { kind: 'session'; id: string }
  | { kind: 'final'; ok: boolean; costUsd: number | null };

export function claudeArgs(o: { mode: ChatMode; sessionId: string | null; model: string }): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  if (o.mode === 'edit') {
    args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,Write,Glob,Grep');
  } else {
    args.push('--allowedTools', 'Read,Glob,Grep');
  }
  if (o.sessionId) args.push('--resume', o.sessionId);
  if (o.model) args.push('--model', o.model);
  return args;
}

function baseName(p: unknown): string {
  return typeof p === 'string' ? (p.split(/[\\/]/).pop() ?? p) : '';
}

function toolLabel(name: string, input: Record<string, unknown>): string {
  const file = baseName(input.file_path);
  switch (name) {
    case 'Read':
      return file ? `Read ${file}` : 'Read';
    case 'Edit':
      return file ? `Edited ${file}` : 'Edited';
    case 'Write':
      return file ? `Wrote ${file}` : 'Wrote';
    case 'Glob':
    case 'Grep':
      return `Searched: ${typeof input.pattern === 'string' ? input.pattern : ''}`;
    default:
      return name;
  }
}

/** Turns Claude Code stream-json lines into normalized events. One instance per turn. */
export class ClaudeParser {
  private sawText = false;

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
    const out: ParsedEvent[] = [];

    if (msg.type === 'system' && msg.subtype === 'init' && typeof msg.session_id === 'string') {
      out.push({ kind: 'session', id: msg.session_id });
    } else if (msg.type === 'stream_event') {
      const d = msg.event?.delta;
      if (msg.event?.type === 'content_block_delta' && d?.type === 'text_delta' && typeof d.text === 'string') {
        this.sawText = true;
        out.push({ kind: 'text', text: d.text });
      }
    } else if (msg.type === 'assistant') {
      const content = msg.message?.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === 'tool_use' && typeof c.name === 'string') {
            out.push({ kind: 'tool', label: toolLabel(c.name, c.input ?? {}) });
          }
        }
      }
    } else if (msg.type === 'result') {
      if (typeof msg.session_id === 'string') out.push({ kind: 'session', id: msg.session_id });
      const denials = Array.isArray(msg.permission_denials) ? msg.permission_denials : [];
      for (const dn of denials) {
        out.push({ kind: 'status', text: `Blocked: ${dn?.tool_name ?? 'a tool'}` });
      }
      if (!this.sawText && typeof msg.result === 'string' && msg.result) {
        out.push({ kind: 'text', text: msg.result });
      }
      out.push({
        kind: 'final',
        ok: !msg.is_error,
        costUsd: typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : null,
      });
    }
    return out;
  }
}
