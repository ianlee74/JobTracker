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
    case "assistant": {
      // The assistant that fills in applications (assistant.ts).
      const a = await import("./assistant.js");
      const personId = Number(args?.personId);
      switch (args?.op) {
        case "state": return a.assistantState(personId);
        case "start": await a.startAssistant(personId, String(args?.text ?? ""), Array.isArray(args?.jobIds) ? args.jobIds.map(Number) : [], args?.later === true); break;
        case "review": await a.reviewAnswers(personId); break;
        case "reply": a.assistantReply(personId, String(args?.text ?? "")); break;
        case "answer": await a.assistantAnswer(personId, String(args?.id ?? ""), { text: args?.text === undefined ? undefined : String(args.text), allow: args?.allow, exact: args?.exact === true, answers: args?.answers }); break;
        case "answers": a.assistantChooseAnswers(personId, String(args?.id ?? ""), args?.answers); break;
        case "interview": a.assistantInterview(personId, String(args?.id ?? ""), args ?? {}); break;
        case "submit": await a.assistantSubmit(personId, Number(args?.jobId)); break;
        case "submitted": a.assistantSubmitted(personId, Number(args?.jobId)); break;
        case "stop": a.assistantInterrupt(personId); break;
        case "clear": a.clearAssistant(personId, Array.isArray(args?.cancel) ? args.cancel.map(Number) : []); break;
        case "report": a.assistantReport(personId, String(args?.id ?? ""), args?.report, args?.sent); break;
        default: throw new Error(`Unknown assistant call "${args?.op}"`);
      }
      return a.assistantState(personId);
    }
    case "feedback":
      return (await import("./feedback.js")).feedbackCall(args);
    case "claudeSignIn": {
      const c = await import("./claude-account.js");
      if (args?.op === "start") await c.startSignIn();
      else if (args?.op === "code") c.signInCode(String(args?.code ?? ""));
      else if (args?.op === "cancel") c.cancelSignIn();
      return c.signInState();
    }
    case "showItemInFolder":
      shell.showItemInFolder(String(args?.path ?? ""));
      return null;
    // The country set in the operating system, such as "US"; "" when unknown.
    case "country":
      return app.getLocaleCountryCode();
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
