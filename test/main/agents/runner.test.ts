import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentEvent, ChatRequest } from '../../../src/shared/api';
import { AgentRunner, agentEnv } from '../../../src/main/agents/runner';
import { spawnCli } from '../../../src/main/proc';

const fx = path.resolve(__dirname, '../../fixtures/agents');
const script = path.join(fx, 'fake-cli.cjs');

let tmp: string;
let root: string;
let fakeArgs: string[];
let fakeEnv: NodeJS.ProcessEnv;
let spawned: { cmd: string; args: string[] }[];
const oldEnv = process.env.TEXPANE_DATA_DIR;

const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  provider: 'claude',
  mode: 'edit',
  message: 'hello',
  openFile: 'a.tex',
  cursorLine: 1,
  selection: null,
  ...over,
});

function makeRunner(): { runner: AgentRunner; events: AgentEvent[] } {
  const runner = new AgentRunner({
    getRoot: () => root,
    getMainFile: () => 'a.tex',
    getCli: (id) => ({ id, installed: true, path: 'fake-' + id, version: '1' }),
    getModel: () => '',
    latestCompile: () => null,
    trashFn: async () => {},
    spawn: (cmd, args, opts) => {
      spawned.push({ cmd, args });
      return spawnCli(process.execPath, [script, ...fakeArgs], { cwd: opts.cwd, env: { ...process.env, ...fakeEnv } });
    },
  });
  const events: AgentEvent[] = [];
  runner.on('event', (e: AgentEvent) => events.push(e));
  return { runner, events };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 25));
};
const done = (events: AgentEvent[]) => events.find((e) => e.kind === 'done') as Extract<AgentEvent, { kind: 'done' }>;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'texpane-run-'));
  process.env.TEXPANE_DATA_DIR = path.join(tmp, 'data');
  root = path.join(tmp, 'doc folder');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a.tex'), 'hello');
  fakeEnv = {};
  spawned = [];
});

afterEach(() => {
  if (oldEnv === undefined) delete process.env.TEXPANE_DATA_DIR;
  else process.env.TEXPANE_DATA_DIR = oldEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('AgentRunner', () => {
  it('emits start, text, tool and done in order, with no user text in args', async () => {
    fakeArgs = ['crlf', path.join(fx, 'claude-edit.jsonl')];
    const { runner, events } = makeRunner();
    const { turnId } = await runner.send(req({ mode: 'ask', message: 'secret "quoted" text' }));
    await until(() => events.some((e) => e.kind === 'done'));
    const kinds = events.map((e) => e.kind);
    expect(kinds[0]).toBe('start');
    expect(kinds[kinds.length - 1]).toBe('done');
    expect(kinds).toContain('text');
    expect(kinds).toContain('tool');
    expect(events.every((e) => e.turnId === turnId)).toBe(true);
    const text = events.flatMap((e) => (e.kind === 'text' ? [e.text] : [])).join('');
    expect(text).toBe('I changed "Hello world" to "Hi there" on line 3 of `a.tex`.');
    expect(done(events)).toMatchObject({
      ok: true, stopped: false, sessionId: '11111111-2222-3333-4444-555555555555', changedFiles: [], snapshotId: null,
    });
    expect(spawned[0].args.join(' ')).not.toContain('secret');
  });

  it('reports changed files in edit mode and resumes the session next turn', async () => {
    fakeArgs = ['edit', 'a.tex'];
    fakeEnv = { FAKE_FIXTURE: path.join(fx, 'claude-edit.jsonl') };
    const { runner, events } = makeRunner();
    await runner.send(req());
    await until(() => events.some((e) => e.kind === 'done'));
    const d = done(events);
    expect(d.changedFiles).toEqual(['a.tex', 'created.tex']);
    expect(d.snapshotId).toBeTruthy();

    events.length = 0;
    await runner.send(req());
    await until(() => events.some((e) => e.kind === 'done'));
    expect(spawned[1].args).toContain('--resume');
    runner.newChat();
    await runner.send(req());
    await until(() => events.filter((e) => e.kind === 'done').length === 2);
    expect(spawned[2].args).not.toContain('--resume');

    const undone = await runner.undo(d.snapshotId!);
    expect(undone.restored).toContain('a.tex');
  });

  it('reports a failed exit', async () => {
    fakeArgs = ['fail'];
    const { runner, events } = makeRunner();
    await runner.send(req({ mode: 'ask' }));
    await until(() => events.some((e) => e.kind === 'done'));
    const err = events.find((e) => e.kind === 'error') as Extract<AgentEvent, { kind: 'error' }>;
    expect(err.message).toContain('not logged in');
    expect(err.message).toContain('Run "claude" once in a terminal');
    expect(done(events).ok).toBe(false);
  });

  it('works with the codex parser', async () => {
    fakeArgs = ['print', path.join(fx, 'codex-edit.jsonl')];
    const { runner, events } = makeRunner();
    await runner.send(req({ provider: 'codex', mode: 'ask' }));
    await until(() => events.some((e) => e.kind === 'done'));
    expect(done(events)).toMatchObject({ ok: true, sessionId: '01aaaaaa-bbbb-7ccc-dddd-eeeeeeeeeeee' });
  });

  it('rejects a second send while running, and stop() ends the turn', async () => {
    fakeArgs = ['hang'];
    const { runner, events } = makeRunner();
    await runner.send(req({ mode: 'ask' }));
    await expect(runner.send(req({ mode: 'ask' }))).rejects.toThrow('A reply is still running');
    await until(() => spawned.length === 1);
    await runner.stop();
    expect(done(events)).toMatchObject({ stopped: true, ok: false });
    // free again afterwards
    fakeArgs = ['print', path.join(fx, 'codex-edit.jsonl')];
    await runner.send(req({ provider: 'codex', mode: 'ask' }));
    await until(() => events.filter((e) => e.kind === 'done').length === 2);
  });
});

describe('agentEnv', () => {
  it('drops Claude Code session variables and keeps user configuration', () => {
    const env = agentEnv({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' });
    expect(env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', PATH: 'p' });
  });
});
