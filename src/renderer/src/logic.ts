import type { AgentEvent, ChatMode, ProviderId } from '@shared/api';

export function pageBadge(
  pages: number | null,
  mainFile: string | null,
  isResumeMarked: boolean,
): 'none' | 'ok' | 'warn' {
  if (pages === null || pages < 1) return 'none';
  const looksLikeResume = isResumeMarked || (mainFile !== null && /resume|cv/i.test(mainFile));
  return pages > 1 && looksLikeResume ? 'warn' : 'ok';
}

export function conflictAction(
  dirty: boolean,
  diskText: string,
  bufferText: string,
): 'ignore' | 'reload' | 'ask' {
  if (diskText === bufferText) return 'ignore';
  return dirty ? 'ask' : 'reload';
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  tools: string[];
  errors: string[];
  changedFiles: string[];
  snapshotId: string | null;
  skippedLarge: string[];
  stopped: boolean;
  /** Which assistant wrote an assistant message. */
  provider?: ProviderId;
}

export interface ChatState {
  busy: boolean;
  turnId: string | null;
  mode: ChatMode | null;
  /** Date.now() when the running turn began, for the elapsed-time indicator. */
  startedAt: number | null;
  messages: ChatMessage[];
}

/** Actions that originate in the UI rather than from the main process. */
export type ChatLocalAction =
  | { kind: 'user'; text: string; mode: ChatMode }
  | { kind: 'localError'; message: string }
  | { kind: 'reset' };

export const initialChat: ChatState = { busy: false, turnId: null, mode: null, startedAt: null, messages: [] };

const blank = (role: ChatMessage['role'], text = ''): ChatMessage => ({
  role,
  text,
  tools: [],
  errors: [],
  changedFiles: [],
  snapshotId: null,
  skippedLarge: [],
  stopped: false,
});

/** Applies `fn` to the last assistant message, creating one if the turn has none yet. */
function onAssistant(state: ChatState, fn: (m: ChatMessage) => ChatMessage): ChatMessage[] {
  const msgs = state.messages.slice();
  const last = msgs[msgs.length - 1];
  if (last && last.role === 'assistant') msgs[msgs.length - 1] = fn(last);
  else msgs.push(fn(blank('assistant')));
  return msgs;
}

export function chatReducer(state: ChatState, e: AgentEvent | ChatLocalAction): ChatState {
  switch (e.kind) {
    case 'reset':
      return initialChat;
    case 'user':
      return {
        ...state,
        busy: true,
        mode: e.mode,
        startedAt: Date.now(),
        messages: [...state.messages, blank('user', e.text)],
      };
    case 'localError':
      return {
        ...state,
        busy: false,
        turnId: null,
        mode: null,
        startedAt: null,
        messages: onAssistant({ ...state, messages: [...state.messages, blank('assistant')] }, (m) => ({
          ...m,
          errors: [...m.errors, e.message],
        })),
      };
    case 'start':
      return {
        ...state,
        busy: true,
        turnId: e.turnId,
        mode: e.mode,
        startedAt: state.startedAt ?? Date.now(),
        messages: [...state.messages, { ...blank('assistant'), provider: e.provider }],
      };
    case 'text':
      return { ...state, messages: onAssistant(state, (m) => ({ ...m, text: m.text + e.text })) };
    case 'tool':
      return { ...state, messages: onAssistant(state, (m) => ({ ...m, tools: [...m.tools, e.label] })) };
    case 'status':
      return { ...state, messages: onAssistant(state, (m) => ({ ...m, tools: [...m.tools, e.text] })) };
    case 'error':
      return { ...state, messages: onAssistant(state, (m) => ({ ...m, errors: [...m.errors, e.message] })) };
    case 'done':
      return {
        ...state,
        busy: false,
        turnId: null,
        mode: null,
        startedAt: null,
        messages: onAssistant(state, (m) => ({
          ...m,
          changedFiles: e.changedFiles,
          snapshotId: e.snapshotId,
          skippedLarge: e.skippedLarge,
          stopped: e.stopped,
        })),
      };
  }
}

const BINARY_EXT = /\.(pdf|png|jpe?g|gif|ttf|otf|zip)$/i;
export const looksBinary = (path: string): boolean => BINARY_EXT.test(path);

export const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
export const parentOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const joinPath = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}
