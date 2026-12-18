import { app, Menu, nativeImage, Tray } from "electron";
import path from "node:path";
import { listPeople } from "../core/db.js";
import { searchBlocker } from "../core/search.js";

/** The tray icon: open the window, run a person's search now, quit. */
let tray: Tray | null = null;

export function createTray(o: { iconPath: string; showWindow: () => void; runNow: (personId: number) => void; quit: () => void }) {
  if (tray) return tray;
  const image = nativeImage.createFromPath(o.iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip("JobTracker");
  const build = () =>
    Menu.buildFromTemplate([
      { label: "Open JobTracker", click: o.showWindow },
      {
        label: "Run job search now",
        submenu: listPeople().map((p) => ({ label: p.name, enabled: !searchBlocker(p), click: () => o.runNow(p.id) })),
      },
      { type: "separator" },
      { label: "Quit JobTracker", click: o.quit },
    ]);
  // Rebuilt on open, so the people list is current.
  tray.on("click", o.showWindow);
  tray.on("right-click", () => tray?.popUpContextMenu(build()));
  tray.setContextMenu(null);
  return tray;
}

export function trayIconPath(rendererDir: string) {
  return path.join(rendererDir, "hound.png");
}

export function destroyTray() {
  tray?.destroy();
  tray = null;
  void app;
}
