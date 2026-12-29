// The preload bridge (src/preload/index.ts). Absent when the UI runs in a plain browser (tests).
export interface DesktopBridge {
  call: (cmd: string, args?: unknown) => Promise<any>;
  on: (topic: string, fn: (data: unknown) => void) => () => void;
  window: (op: 'minimize' | 'maximize' | 'fullscreen' | 'close' | 'leave' | 'state') => Promise<{ maximized: boolean; fullScreen: boolean } | null>;
  pathForFile: (file: File) => string;
  platform: string;
}

declare global {
  interface Window {
    jobTracker?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : window.jobTracker;

// The app's API lives on its own jobtracker:// origin. The built app is served from that origin,
// so plain '/api/...' paths work; the dev renderer comes from Vite's http server and needs the
// origin spelled out.
export const API_BASE = typeof location === 'undefined' || location.protocol === 'jobtracker:' ? '' : 'jobtracker://app';

export function apiUrl(path: string): string {
  return API_BASE + path;
}

/** What went wrong in a desktop call, without Electron's wrapping. */
export function callError(err: any): string {
  return String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
}

/** Runs fn whenever the database changes (an edit here, or another process such as MCP). */
export function onDbChanged(fn: () => void): () => void {
  return desktop?.on('db.changed', fn) ?? (() => {});
}
