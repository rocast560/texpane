import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@shared/api';
import { chatReducer, conflictAction, initialChat, pageBadge } from '../../src/renderer/src/logic';

describe('pageBadge', () => {
  it('is none without a page count', () => {
    expect(pageBadge(null, 'resume.tex', false)).toBe('none');
  });
  it('warns when a resume runs past one page', () => {
    expect(pageBadge(2, 'my-Resume.tex', false)).toBe('warn');
    expect(pageBadge(3, 'CV.tex', false)).toBe('warn');
    expect(pageBadge(2, 'main.tex', true)).toBe('warn');
  });
  it('is ok for one page or non-resume documents', () => {
    expect(pageBadge(1, 'resume.tex', false)).toBe('ok');
    expect(pageBadge(12, 'thesis.tex', false)).toBe('ok');
    expect(pageBadge(2, null, false)).toBe('ok');
  });
});

describe('conflictAction', () => {
  it('ignores equal text', () => {
    expect(conflictAction(true, 'a', 'a')).toBe('ignore');
    expect(conflictAction(false, 'a', 'a')).toBe('ignore');
  });
  it('reloads a clean buffer', () => {
    expect(conflictAction(false, 'new', 'old')).toBe('reload');
  });
  it('asks when the buffer has unsaved changes', () => {
    expect(conflictAction(true, 'new', 'mine')).toBe('ask');
  });
});

describe('chatReducer', () => {
  it('folds a full turn into one assistant message', () => {
    const events: AgentEvent[] = [
      { kind: 'start', turnId: 't1', provider: 'claude', mode: 'edit' },
      { kind: 'text', turnId: 't1', text: 'Fixing ' },
      { kind: 'text', turnId: 't1', text: 'it.' },
      { kind: 'tool', turnId: 't1', label: 'Edited resume.tex' },
      {
        kind: 'done',
        turnId: 't1',
        ok: true,
        stopped: false,
        sessionId: 's',
        costUsd: null,
        changedFiles: ['resume.tex'],
        snapshotId: 'snap1',
        skippedLarge: [],
      },
    ];
    let state = chatReducer(initialChat, events[0]);
    expect(state.busy).toBe(true);
    expect(state.turnId).toBe('t1');
    expect(state.mode).toBe('edit');
    for (const e of events.slice(1)) state = chatReducer(state, e);
    expect(state.busy).toBe(false);
    expect(state.messages).toHaveLength(1);
    const m = state.messages[0];
    expect(m.role).toBe('assistant');
    expect(m.text).toBe('Fixing it.');
    expect(m.tools).toEqual(['Edited resume.tex']);
    expect(m.changedFiles).toEqual(['resume.tex']);
    expect(m.snapshotId).toBe('snap1');
  });

  it('records errors and status lines', () => {
    let s = chatReducer(initialChat, { kind: 'start', turnId: 't', provider: 'codex', mode: 'ask' });
    s = chatReducer(s, { kind: 'status', turnId: 't', text: 'Thinking' });
    s = chatReducer(s, { kind: 'error', turnId: 't', message: 'not signed in' });
    expect(s.messages[0].tools).toEqual(['Thinking']);
    expect(s.messages[0].errors).toEqual(['not signed in']);
  });

  it('adds the user message and busy state before the turn starts', () => {
    const s = chatReducer(initialChat, { kind: 'user', text: 'hi', mode: 'edit' });
    expect(s.busy).toBe(true);
    expect(s.messages[0]).toMatchObject({ role: 'user', text: 'hi' });
    const failed = chatReducer(s, { kind: 'localError', message: 'boom' });
    expect(failed.busy).toBe(false);
    expect(failed.messages[1].errors).toEqual(['boom']);
  });
});
