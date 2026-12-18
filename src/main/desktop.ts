import { app, dialog, shell, type BrowserWindow } from "electron";

/**
 * Calls the renderer makes that are about the desktop rather than the data: opening files and
 * folders, file pickers, the app version. Data goes through the /api routes instead.
 */
export async function desktopCall(cmd: string, args: any, win: BrowserWindow | null): Promise<unknown> {
  switch (cmd) {
    case "version":
      return app.getVersion();
    case "openPath":
      return shell.openPath(String(args?.path ?? ""));
    case "showItemInFolder":
      shell.showItemInFolder(String(args?.path ?? ""));
      return null;
    case "pickFile": {
      const r = await dialog.showOpenDialog(win ?? undefined!, {
        properties: ["openFile"],
        filters: args?.filters,
        title: args?.title,
      });
      return r.canceled ? null : r.filePaths[0] ?? null;
    }
    case "pickFolder": {
      const r = await dialog.showOpenDialog(win ?? undefined!, { properties: ["openDirectory", "createDirectory"], title: args?.title });
      return r.canceled ? null : r.filePaths[0] ?? null;
    }
    default:
      throw new Error(`Unknown desktop call "${cmd}"`);
  }
}
