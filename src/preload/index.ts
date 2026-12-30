import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";

// Every `on` adds a listener to the one channel; the default warning at 11 is just a busy page.
ipcRenderer.setMaxListeners(50);

/**
 * The renderer's only door to the desktop. Data still goes through fetch('/api/...') on the
 * jobtracker:// origin; this adds the window buttons, events from main, desktop calls, and the
 * real path of a dropped or picked file. Built as CommonJS because sandboxed preloads can't be
 * ES modules.
 */
contextBridge.exposeInMainWorld("jobTracker", {
  call: (cmd: string, args?: unknown) => ipcRenderer.invoke("jt:call", cmd, args),
  on: (topic: string, fn: (data: unknown) => void) => {
    const listener = (_e: IpcRendererEvent, t: string, data: unknown) => {
      if (t === topic) fn(data);
    };
    ipcRenderer.on("jt:topic", listener);
    return () => {
      ipcRenderer.removeListener("jt:topic", listener);
    };
  },
  window: (op: "minimize" | "maximize" | "fullscreen" | "close" | "leave" | "state") => ipcRenderer.invoke("jt:window", op),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  platform: process.platform,
});
