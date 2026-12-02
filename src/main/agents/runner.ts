import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { PROVIDER_NAMES } from '../../shared/api';
import type { AgentEvent, ChatRequest, CliStatus, CompileResult, ProviderId } from '../../shared/api';
import { killTree, spawnCli } from '../proc';
import { ClaudeParser, claudeArgs, type ParsedEvent } from './claude';
import { CodexParser, codexArgs } from './codex';
import { buildPrompt } from './prompt';
import { diffSnapshot, pruneSnapshots, restoreSnapshot, takeSnapshot } from './snapshot';

export interface RunnerDeps {
  getRoot(): string | null;
  getMainFile(): string | null;
  getCli(id: ProviderId): CliStatus | undefined;
  getModel(id: ProviderId): string;
  latestCompile(): CompileResult | null;
  trashFn(abs: string): Promise<void>;
  spawn?: typeof spawnCli;
}

interface Turn {
  id: string;
  child: ChildProcess | null;
  stopped: boolean;
  finished: Promise<void>;
}

const STDERR_TAIL = 1500;

// Variables that tie a process to a running Claude Code session. If TexPane was
// started from a Claude Code terminal they would make the child CLI think it is
// nested inside that session. User configuration variables are kept.
const SESSION_VARS = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_PID',
];

export function agentEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const k of Object.keys(env)) {
    if (SESSION_VARS.includes(k.toUpperCase())) delete env[k];
  }
  return env;
}

export class AgentRunner extends EventEmitter {
  private current: Turn | null = null;
  private sessions = new Map<string, string>();

  constructor(private deps: RunnerDeps) {
    super();
  }

  private emitEvent(e: AgentEvent): void {
    this.emit('event', e);
  }

  async send(req: ChatRequest): Promise<{ turnId: string }> {
    if (this.current) throw new Error('A reply is still running');
    const root = this.deps.getRoot();
    if (!root) throw new Error('Open a folder first');
    const cli = this.deps.getCli(req.provider);
    if (!cli?.installed || !cli.path) throw new Error(`${PROVIDER_NAMES[req.provider]} is not installed`);

    const turn: Turn = { id: randomUUID(), child: null, stopped: false, finished: Promise.resolve() };
    this.current = turn;
    this.emitEvent({ kind: 'start', turnId: turn.id, provider: req.provider, mode: req.mode });
    turn.finished = this.run(turn, root, cli.path, req).catch((err) => {
      this.emitEvent({ kind: 'error', turnId: turn.id, message: String(err?.message ?? err) });
      this.emitEvent({
        kind: 'done',
        turnId: turn.id,
        ok: false,
        stopped: turn.stopped,
        sessionId: null,
        costUsd: null,
        changedFiles: [],
        snapshotId: null,
        skippedLarge: [],
      });
    }).finally(() => {
      if (this.current === turn) this.current = null;
    });
    return { turnId: turn.id };
  }

  private async run(turn: Turn, root: string, cliPath: string, req: ChatRequest): Promise<void> {
    let snapshotId: string | null = null;
    let skippedLarge: string[] = [];
    if (req.mode === 'edit') {
      const snap = await takeSnapshot(root);
      snapshotId = snap.id;
      skippedLarge = snap.skippedLarge;
      void pruneSnapshots(root).catch(() => {});
    }

    const key = `${root}|${req.provider}`;
    const argOpts = { mode: req.mode, sessionId: this.sessions.get(key) ?? null, model: this.deps.getModel(req.provider) };
    const args = req.provider === 'claude' ? claudeArgs(argOpts) : codexArgs(argOpts);
    const parser = req.provider === 'claude' ? new ClaudeParser() : new CodexParser();
    const prompt = buildPrompt({
      root,
      mainFile: this.deps.getMainFile(),
      req,
      compile: this.deps.latestCompile(),
    });

    let sessionId: string | null = null;
    let final: { ok: boolean; costUsd: number | null } | null = null;
    let stderr = '';
    let spawnError: string | null = null;

    const handle = (events: ParsedEvent[]): void => {
      for (const ev of events) {
        if (ev.kind === 'text') this.emitEvent({ kind: 'text', turnId: turn.id, text: ev.text });
        else if (ev.kind === 'tool') this.emitEvent({ kind: 'tool', turnId: turn.id, label: ev.label });
        else if (ev.kind === 'status') this.emitEvent({ kind: 'status', turnId: turn.id, text: ev.text });
        else if (ev.kind === 'error') this.emitEvent({ kind: 'error', turnId: turn.id, message: ev.message });
        else if (ev.kind === 'session') {
          sessionId = ev.id;
          this.sessions.set(key, ev.id);
        } else final = { ok: ev.ok, costUsd: ev.costUsd };
      }
    };

    const code = await new Promise<number | null>((resolve) => {
      if (turn.stopped) {
        resolve(null);
        return;
      }
      let child: ChildProcess;
      try {
        child = (this.deps.spawn ?? spawnCli)(cliPath, args, { cwd: root, env: agentEnv() });
      } catch (err) {
        spawnError = String(err);
        resolve(null);
        return;
      }
      turn.child = child;
      const decoder = new StringDecoder('utf8');
      let buf = '';
      const feed = (chunk: string): void => {
        buf += chunk;
        const parts = buf.split('\n');
        buf = parts.pop() ?? '';
        for (const p of parts) handle(parser.push(p.replace(/\r$/, '')));
      };
      child.stdout?.on('data', (d: Buffer) => feed(decoder.write(d)));
      child.stderr?.on('data', (d: Buffer) => {
        stderr = (stderr + d.toString('utf8')).slice(-STDERR_TAIL * 2);
      });
      child.stdin?.on('error', () => {});
      child.stdin?.end(prompt);
      child.on('error', (err) => {
        spawnError = String(err);
        resolve(null);
      });
      child.on('close', (c) => {
        feed(decoder.end());
        if (buf) handle(parser.push(buf.replace(/\r$/, '')));
        buf = '';
        resolve(c);
      });
    });

    const fin = final as { ok: boolean; costUsd: number | null } | null;
    if (!turn.stopped && !fin && (code !== 0 || spawnError)) {
      const cliName = req.provider;
      const detail = spawnError ?? stderr.trim().slice(-STDERR_TAIL);
      this.emitEvent({
        kind: 'error',
        turnId: turn.id,
        message: `${detail ? detail + '\n' : ''}Run "${cliName}" once in a terminal to sign in or see the full error.`,
      });
    }

    let changedFiles: string[] = [];
    let outSnapshot: string | null = null;
    if (snapshotId) {
      try {
        const d = await diffSnapshot(root, snapshotId);
        changedFiles = [...d.changed, ...d.created, ...d.deleted];
        if (changedFiles.length > 0) outSnapshot = snapshotId;
      } catch {
        // snapshot unreadable; report no changes rather than failing the turn
      }
    }

    this.emitEvent({
      kind: 'done',
      turnId: turn.id,
      ok: !turn.stopped && (fin ? fin.ok : code === 0),
      stopped: turn.stopped,
      sessionId,
      costUsd: fin?.costUsd ?? null,
      changedFiles,
      snapshotId: outSnapshot,
      skippedLarge,
    });
  }

  async stop(): Promise<void> {
    const turn = this.current;
    if (!turn) return;
    turn.stopped = true;
    await killTree(turn.child?.pid);
    await turn.finished;
  }

  newChat(): void {
    const root = this.deps.getRoot();
    if (!root) return;
    for (const k of [...this.sessions.keys()]) if (k.startsWith(`${root}|`)) this.sessions.delete(k);
  }

  async undo(snapshotId: string): Promise<{ restored: string[]; trashed: string[] }> {
    const root = this.deps.getRoot();
    if (!root) throw new Error('Open a folder first');
    return restoreSnapshot(root, snapshotId, this.deps.trashFn);
  }
}
