import { app, clipboard, dialog, shell, type BrowserWindow } from "electron";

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
    case "copyText":
      clipboard.writeText(String(args?.text ?? ""));
      return null;
    case "openWeb": {
      // Only web pages, in the default browser (a job's Apply tab opens its application page).
      const url = new URL(String(args?.url ?? ""));
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only web addresses can be opened");
      await shell.openExternal(url.href);
      return null;
    }
    case "startApplySession":
      await (await import("./apply-session.js")).startApplySession(Number(args?.personId));
      return null;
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
