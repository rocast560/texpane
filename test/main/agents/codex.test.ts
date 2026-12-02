import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParsedEvent } from '../../../src/main/agents/claude';
import { CodexParser, codexArgs } from '../../../src/main/agents/codex';

const dir = path.resolve(__dirname, '../../fixtures/agents');
function parse(file: string): ParsedEvent[] {
  const p = new CodexParser();
  return fs
    .readFileSync(path.join(dir, file), 'utf8')
    .split(/\r?\n/)
    .flatMap((l) => p.push(l));
}

describe('CodexParser', () => {
  it('normalizes an edit stream', () => {
    const ev = parse('codex-edit.jsonl');
    expect(ev.find((e) => e.kind === 'session')).toEqual({
      kind: 'session',
      id: '01aaaaaa-bbbb-7ccc-dddd-eeeeeeeeeeee',
    });
    const text = ev.flatMap((e) => (e.kind === 'text' ? [e.text] : [])).join('');
    expect(text).toContain('Changed “Hello world” to “Hi there” in a.tex.');
    expect(text).toContain('\n\nChanged');
    const tools = ev.flatMap((e) => (e.kind === 'tool' ? [e.label] : []));
    expect(tools.some((t) => t.startsWith('Ran: Get-Content'))).toBe(true);
    expect(tools[0]).not.toContain('powershell');
    expect(ev.filter((e) => e.kind === 'final')).toEqual([{ kind: 'final', ok: true, costUsd: null }]);
  });

  it('reports errors and a failed turn', () => {
    const ev = parse('codex-error.jsonl');
    expect(ev.filter((e) => e.kind === 'error')).toHaveLength(2);
    expect(ev.find((e) => e.kind === 'final')).toMatchObject({ ok: false });
  });

  it('ignores non-JSON lines', () => {
    const p = new CodexParser();
    expect(p.push('Reading prompt from stdin...')).toEqual([]);
    expect(p.push('{bad')).toEqual([]);
    expect(p.push('{"type":"mystery"}')).toEqual([]);
  });

  it('names edited files and truncates long commands', () => {
    const p = new CodexParser();
    expect(
      p.push('{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"C:\\\\x\\\\a.tex","kind":"update"}]}}'),
    ).toEqual([{ kind: 'tool', label: 'Edited a.tex' }]);
    const long = 'x'.repeat(200);
    const [t] = p.push(JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: long } }));
    expect(t.kind === 'tool' && t.label.length).toBeLessThanOrEqual(86);
  });
});

describe('codexArgs', () => {
  it('first turn', () => {
    expect(codexArgs({ mode: 'edit', sessionId: null, model: 'gpt-x' })).toEqual([
      'exec', '--json', '--skip-git-repo-check', '-c', 'sandbox_mode=workspace-write', '-m', 'gpt-x', '-',
    ]);
  });

  it('resume in ask mode', () => {
    expect(codexArgs({ mode: 'ask', sessionId: 'tid', model: '' })).toEqual([
      'exec', 'resume', '--json', '--skip-git-repo-check', '-c', 'sandbox_mode=read-only', 'tid', '-',
    ]);
  });
});
