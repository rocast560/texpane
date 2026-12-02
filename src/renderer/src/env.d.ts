/// <reference types="vite/client" />
import type { TexPaneApi } from '@shared/api';

declare global {
  interface Window {
    texpane: TexPaneApi;
  }
}

export {};
