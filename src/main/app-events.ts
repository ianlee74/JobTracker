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
let database: any = null;

export function context(): AppContext | null {
  return ctx;
}

export async function started(c: AppContext) {
  ctx = c;
  const { db } = await import("../core/db.js");
  database = db;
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

/**
 * Whether closing the window leaves the app in the tray: Settings → App's toggle when it has
 * been set, otherwise only while some person has a search schedule on or a mailbox monitored.
 */
export function keepsRunning(): boolean {
  const set = readConfig().keepInTray;
  if (typeof set === "boolean") return set;
  return anythingToWatch();
}

function anythingToWatch(): boolean {
  try {
    return Boolean(database?.prepare("SELECT 1 FROM people WHERE search_enabled = 1 UNION ALL SELECT 1 FROM email_accounts LIMIT 1").get());
  } catch {
    return false;
  }
}

export function windowClosing(_e: Event, _w: BrowserWindow) {}
