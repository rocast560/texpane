import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, invokeChannel, type TexPaneApi } from '@shared/api';

const api: Record<string, unknown> = {};

for (const name of IPC.invoke) {
  api[name] = (...args: unknown[]) => ipcRenderer.invoke(invokeChannel(name), ...args);
}

function subscribe(channel: string) {
  return (cb: (payload: unknown) => void) => {
    const handler = (_e: IpcRendererEvent, payload: unknown) => cb(payload);
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };
}

api.onFsChange = subscribe(IPC.events.fsChange);
api.onCompile = subscribe(IPC.events.compile);
api.onCompileStart = subscribe(IPC.events.compileStart);
api.onAgentEvent = subscribe(IPC.events.agentEvent);

contextBridge.exposeInMainWorld('texpane', api as unknown as TexPaneApi);
