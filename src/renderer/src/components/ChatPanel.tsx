import { useEffect, useRef, useState } from 'react';
import {
  INSTALL_URLS,
  PROVIDER_NAMES,
  QUICK_ACTIONS,
  type ChatMode,
  type CliStatus,
  type ProviderId,
} from '@shared/api';
import type { ChatState } from '../logic';

/** "Working… 12 s" so a stalled CLI is easy to spot (Stop ends it). */
function Working({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  return <div className="working">Working… {secs >= 2 ? `${secs} s` : ''}</div>;
}

interface Props {
  state: ChatState;
  clis: CliStatus[] | null;
  provider: ProviderId;
  mode: ChatMode;
  hasFolder: boolean;
  undone: Set<string>;
  onProvider(p: ProviderId): void;
  onMode(m: ChatMode): void;
  onSend(message: string): void;
  onStop(): void;
  onNewChat(): void;
  onRecheck(): void;
  onUndo(snapshotId: string): void;
}

const PROVIDERS: ProviderId[] = ['claude', 'codex'];

export function ChatPanel(p: Props) {
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const status = (id: ProviderId) => p.clis?.find((c) => c.id === id);
  const cur = status(p.provider);
  const ready = !!cur?.installed && p.hasFolder;
  const canSend = ready && !p.state.busy;

  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [p.state.messages]);

  const send = (msg: string) => {
    const m = msg.trim();
    if (!m || !canSend) return;
    stick.current = true;
    setText('');
    p.onSend(m);
  };

  return (
    <div className="chat-panel">
      <div className="chat-head">
        <div className="tabs">
          {PROVIDERS.map((id) => {
            const s = status(id);
            return (
              <button
                key={id}
                className={`tab ${p.provider === id ? 'active' : ''}`}
                disabled={p.state.busy}
                onClick={() => p.onProvider(id)}
              >
                <span className={`dot ${s?.installed ? 'dot-ok' : 'dot-off'}`} />
                {PROVIDER_NAMES[id]}
              </button>
            );
          })}
        </div>
        <span className="spacer" />
        <button className="mini" onClick={p.onRecheck} title="Check for installed assistants again">
          Re-check
        </button>
        <button className="mini" onClick={p.onNewChat} disabled={p.state.busy} title="Start a new conversation">
          New chat
        </button>
      </div>
      <div className="chat-sub">
        {cur === undefined ? (
          <span className="muted">Checking…</span>
        ) : cur.installed ? (
          <span className="muted">{cur.version ? `Version ${cur.version}` : 'Installed'}</span>
        ) : (
          <span className="muted">
            Not installed ·{' '}
            <button className="link" onClick={() => void window.texpane.openExternal(INSTALL_URLS[p.provider])}>
              Install
            </button>
            {cur.error ? ` · ${cur.error}` : ''}
          </span>
        )}
        <span className="spacer" />
        <div className="seg">
          <button className={p.mode === 'edit' ? 'on' : ''} onClick={() => p.onMode('edit')} title="The assistant may change files">
            Edit
          </button>
          <button className={p.mode === 'ask' ? 'on' : ''} onClick={() => p.onMode('ask')} title="Read-only answers">
            Ask
          </button>
        </div>
      </div>
      <div className="chips">
        {QUICK_ACTIONS.map((a) => (
          <button key={a.id} className="chip" disabled={!canSend} onClick={() => send(a.message)}>
            {a.label}
          </button>
        ))}
      </div>
      <div
        className="messages"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {p.state.messages.length === 0 && (
          <div className="empty">
            {!p.hasFolder
              ? 'Open a folder to chat.'
              : cur && !cur.installed
                ? `${PROVIDER_NAMES[p.provider]} isn't installed.`
                : 'Ask for a change, or pick a quick action.'}
          </div>
        )}
        {p.state.messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}`}>
            {m.role === 'user' ? (
              <div className="bubble">{m.text}</div>
            ) : (
              <>
                {m.provider && <div className="msg-who">{PROVIDER_NAMES[m.provider]}</div>}
                {m.tools.map((t, j) => (
                  <div key={j} className="tool-line">
                    {t}
                  </div>
                ))}
                {m.text && <div className="assistant-text">{m.text}</div>}
                {m.errors.map((er, j) => (
                  <div key={j} className="error-line">
                    {er}
                  </div>
                ))}
                {m.stopped && <div className="muted small">Stopped</div>}
                {m.changedFiles.length > 0 && (
                  <div className="changed">
                    <span>Changed: {m.changedFiles.join(', ')}</span>
                    {m.snapshotId &&
                      (p.undone.has(m.snapshotId) ? (
                        <span className="muted"> · Undone</span>
                      ) : (
                        <button className="link" disabled={p.state.busy} onClick={() => p.onUndo(m.snapshotId!)}>
                          Undo
                        </button>
                      ))}
                  </div>
                )}
                {m.skippedLarge.length > 0 && (
                  <div className="muted small">
                    Not backed up (over 20 MB, so Undo can't restore them): {m.skippedLarge.join(', ')}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {p.state.busy && <Working since={p.state.startedAt} />}
      </div>
      <div className="composer">
        <textarea
          rows={3}
          value={text}
          disabled={!ready}
          placeholder={
            !p.hasFolder ? 'Open a folder first' : cur?.installed ? `Message ${PROVIDER_NAMES[p.provider]}` : 'Assistant not installed'
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(text);
            }
          }}
        />
        {p.state.busy ? (
          <button className="btn" onClick={p.onStop}>
            Stop
          </button>
        ) : (
          <button className="btn primary" disabled={!canSend || !text.trim()} onClick={() => send(text)}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
