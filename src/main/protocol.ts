import { net, protocol } from "electron";
import { stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
// The router (and through it the database) loads on the first request, not at startup, so a
// pending data import can replace the database before anything opens it.
const router = () => import("./router.js");

/**
 * The app's own origin, jobtracker://app/. It serves the built renderer and answers the
 * renderer's `fetch('/api/...')` calls in-process (router.ts), so the UI code keeps its REST
 * calls while nothing listens on the network.
 */
export const SCHEME = "jobtracker";
export const ORIGIN = `${SCHEME}://app`;

/** Must run before the app is ready. */
export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]);
}

export function handleScheme(rendererDir: string) {
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url);
    if (url.host !== "app") return new Response("Not found", { status: 404 });
    if (url.pathname.startsWith("/api/")) {
      const res = await (await router()).handleApi(req);
      if (req.method !== "GET") void import("./app-events.js").then((m) => m.changedHere());
      // The dev renderer is served from Vite's http origin and calls the API cross-origin.
      res.headers.set("Access-Control-Allow-Origin", "*");
      return res;
    }
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    let file = path.join(rendererDir, rel);
    if (!file.startsWith(rendererDir)) return new Response("Forbidden", { status: 403 });
    try {
      if (!(await stat(file)).isFile()) throw new Error("not a file");
    } catch {
      file = path.join(rendererDir, "index.html"); // SPA fallback
    }
    const res = await net.fetch(pathToFileURL(file).href);
    const type = (await router()).MIME[path.extname(file).toLowerCase()];
    return type ? new Response(res.body, { status: res.status, headers: { "Content-Type": type } }) : res;
  });
}
