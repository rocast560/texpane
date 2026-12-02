import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeParser, claudeArgs, type ParsedEvent } from '../../../src/main/agents/claude';

const dir = path.resolve(__dirname, '../../fixtures/agents');
function parse(file: string): ParsedEvent[] {
  const p = new ClaudeParser();
  return fs
    .readFileSync(path.join(dir, file), 'utf8')
    .split(/\r?\n/)
    .flatMap((l) => p.push(l));
}

describe('ClaudeParser', () => {
  it('normalizes an edit stream', () => {
    const ev = parse('claude-edit.jsonl');
    expect(ev.find((e) => e.kind === 'session')).toEqual({
      kind: 'session',
      id: '11111111-2222-3333-4444-555555555555',
    });
    const tools = ev.flatMap((e) => (e.kind === 'tool' ? [e.label] : []));
    expect(tools).toContain('Edited a.tex');
    expect(tools).toContain('Searched: **/a.tex');
    const text = ev.flatMap((e) => (e.kind === 'text' ? [e.text] : [])).join('');
    expect(text).toBe('I changed "Hello world" to "Hi there" on line 3 of `a.tex`.');
    const finals = ev.filter((e) => e.kind === 'final');
    expect(finals).toEqual([{ kind: 'final', ok: true, costUsd: 0.00705588 }]);
  });

  it('ignores non-JSON lines', () => {
    const p = new ClaudeParser();
    expect(p.push('Warning: something')).toEqual([]);
    expect(p.push('')).toEqual([]);
    expect(p.push('{bad')).toEqual([]);
    expect(p.push('{"type":"mystery"}')).toEqual([]);
  });

  it('reports blocked tools and a failed result', () => {
    const ev = parse('claude-error.jsonl');
    expect(ev).toContainEqual({ kind: 'status', text: 'Blocked: Bash' });
    const final = ev.find((e) => e.kind === 'final');
    expect(final).toMatchObject({ ok: false });
  });

  it('uses the result text when nothing streamed', () => {
    const p = new ClaudeParser();
    const ev = p.push('{"type":"result","is_error":false,"result":"Done.","session_id":"s","total_cost_usd":0.1}');
    expect(ev.map((e) => e.kind)).toEqual(['session', 'text', 'final']);
  });
});

describe('claudeArgs', () => {
  it('ask mode is read-only and resumes a session', () => {
    const a = claudeArgs({ mode: 'ask', sessionId: 'abc', model: '' });
    expect(a).not.toContain('acceptEdits');
    expect(a).toContain('Read,Glob,Grep');
    expect(a.slice(a.indexOf('--resume'))).toEqual(['--resume', 'abc']);
  });

  it('edit mode accepts edits and passes a model', () => {
    const a = claudeArgs({ mode: 'edit', sessionId: null, model: 'sonnet' });
    expect(a).toContain('acceptEdits');
    expect(a).not.toContain('--resume');
    expect(a.slice(-2)).toEqual(['--model', 'sonnet']);
  });
});
