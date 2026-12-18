import type { BrowserWindow, Event } from "electron";
import { readConfig } from "../core/config.js";

/**
 * App-wide events of the window mode: the database watcher that tells every page when another
 * process (the MCP server, a scheduled search) has written, and what closing the window does.
 */
export interface AppContext {
  showWindow: () => void;
  getWindow: () => BrowserWindow | null;
  broadcast: (topic: string, data?: unknown) => void;
}

let ctx: AppContext | null = null;

export function context(): AppContext | null {
  return ctx;
}

export async function started(c: AppContext) {
  ctx = c;
  const { db } = await import("../core/db.js");
  // PRAGMA data_version changes when another connection commits, so polling it is a cheap way
  // to notice writes from the MCP process or a headless search.
  let last = db.prepare("PRAGMA data_version").get().data_version;
  setInterval(() => {
    const now = db.prepare("PRAGMA data_version").get().data_version;
    if (now !== last) {
      last = now;
      c.broadcast("db.changed");
    }
  }, 2000).unref();
}

/** Writes made through the app's own API. */
export function changedHere() {
  ctx?.broadcast("db.changed");
}

/** Whether closing the window leaves the app in the tray (Settings → App, on by default). */
export function keepsRunning(): boolean {
  return readConfig().keepInTray !== false;
}

export function windowClosing(_e: Event, _w: BrowserWindow) {}
