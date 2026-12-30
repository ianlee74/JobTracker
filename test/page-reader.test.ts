import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import electron from "electron";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { formatPage, isPrivateAddress, mayClick, PAGE_TEXT_LIMIT } from "../src/core/page-reader.js";

test("only labels that read are clicked", () => {
  for (const l of ["Next", "Show more", "Work site", "0 days / week in-office – remote", "Apply filters", "Remote (12)"]) expect(mayClick(l), l).toBe(true);
  for (const l of ["Apply now", "Apply", "Submit", "Sign in", "Log out", "Upload resume", "Turn on job alerts", "Add to cart", "Save job", "Favourite this job", "Accept all"]) expect(mayClick(l), l).toBe(false);
});

test("addresses on this computer or its network are private", () => {
  for (const h of ["localhost", "a.localhost", "printer.local", "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "[::1]", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "[::ffff:7f00:1]"]) expect(isPrivateAddress(h), h).toBe(true);
  for (const h of ["example.com", "8.8.8.8", "172.32.0.1", "192.169.1.1", "100.128.0.1", "2606:4700::1111", "local.example.com"]) expect(isPrivateAddress(h), h).toBe(false);
});

test("a long page is returned in parts", () => {
  const page = { url: "https://x.example/", title: "Jobs", status: 200, text: "a".repeat(PAGE_TEXT_LIMIT) + "END", controls: ["Next"], notes: [] };
  const first = formatPage(page);
  expect(first).toContain(`offset ${PAGE_TEXT_LIMIT}`);
  expect(first).toContain("Can be clicked: Next");
  expect(first).not.toContain("END");
  expect(formatPage(page, PAGE_TEXT_LIMIT)).toContain("END");
  expect(formatPage({ ...page, text: "" })).toContain("The page shows no text.");
});

// The built app reading script-made pages from a server here, as a search run would.
const built = fs.existsSync(path.resolve("out/main/index.js"));
const skip = !built && !process.env.CI;
const BLOB = "Rfw".repeat(400);
const FILLER = "Our teams build things people use every day. ".repeat(12);
const BOARD = `<!doctype html><title>Careers</title><body><main><input type="search" placeholder="Search jobs"><button id="remote">Remote only</button><button id="next">Next</button><button id="apply">Apply now</button><div id="list"></div></main><script>
  let q = '', remote = false, page = 1;
  const jobs = [['Platform Engineer','Remote'],['Office Manager','Denver'],['Data Engineer','Remote'],['Platform Lead','Denver']];
  const draw = () => setTimeout(() => {
    const hits = jobs.filter(([t, l]) => t.toLowerCase().includes(q) && (!remote || l === 'Remote'));
    document.getElementById('list').innerHTML = '<p>${FILLER}</p><p>${BLOB}</p><p>' + hits.length + ' jobs, page ' + page + '</p>' + hits.map(([t, l]) => '<a href="/job/' + t.replace(' ', '-') + '"><h3>' + t + '</h3><p>' + l + '</p></a>').join('');
  }, 600);
  document.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { q = e.target.value.toLowerCase(); history.replaceState(0, '', '?q=' + q); draw(); } });
  document.getElementById('remote').onclick = () => { remote = true; draw(); };
  document.getElementById('next').onclick = () => { page++; draw(); };
  document.getElementById('apply').onclick = () => fetch('/applied');
  draw();
</script>`;
const hits: string[] = [];
let server: http.Server;
let secret: http.Server;
let base = "";
let secretUrl = "";
let client: Client;
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

beforeAll(async () => {
  if (skip) return;
  secret = http.createServer((_q, res) => {
    hits.push("secret");
    res.setHeader("access-control-allow-origin", "*");
    res.end("router password");
  });
  secretUrl = `http://127.0.0.1:${await listen(secret)}/`;
  server = http.createServer((q, res) => {
    const p = q.url!.split("?")[0]!;
    hits.push(p);
    if (p === "/limited") {
      res.statusCode = 429;
      return res.end("Please try again later");
    }
    if (p === "/away") {
      res.writeHead(302, { location: secretUrl });
      return res.end();
    }
    res.setHeader("content-type", "text/html");
    if (p === "/framed") return res.end(`<title>Framed</title><p>${FILLER}</p><iframe src="/board" width="900" height="900"></iframe>`);
    if (p === "/nosy") return res.end(`<title>Nosy</title><p>${FILLER}</p><p id="o">waiting</p><script>fetch(${JSON.stringify(secretUrl)}).then(r => r.text()).then(t => o.textContent = t, () => o.textContent = 'blocked')</script>`);
    res.end(BOARD);
  });
  const port = await listen(server);
  base = `http://127.0.0.1:${port}`;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-page-"));
  client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StdioClientTransport({ command: electron as unknown as string, args: [".", "--mcp"], env: { ...(process.env as Record<string, string>), JOBTRACKER_HOME: home, JOBTRACKER_TEST_PAGE_HOST: `127.0.0.1:${port}` } }),
  );
});
afterAll(async () => {
  await client?.close();
  server?.close();
  secret?.close();
});

const read = async (args: Record<string, unknown>) => {
  const r: any = await client.callTool({ name: "read_web_page", arguments: args });
  return { error: !!r.isError, text: r.content[0].text as string };
};

test.skipIf(skip)("reads a board its scripts fill in, with each job's address", async () => {
  const r = await read({ url: `${base}/board` });
  expect(r.text).toContain("4 jobs, page 1");
  expect(r.text).not.toContain("RfwRfw");
  expect(r.text).toContain(`(${base}/job/Platform-Engineer)`);
  expect(r.text).toMatch(/Can be clicked:.*Remote only \| Next/);
  expect(r.text).not.toMatch(/Can be clicked:.*Apply now/);
});

test.skipIf(skip)("uses the page's search box, filters and paging, but never applies", async () => {
  const r = await read({ url: `${base}/board`, search: "platform", click: ["Remote only", "Next", "Apply now"] });
  expect(r.text).toContain("1 jobs, page 2");
  expect(r.text).toContain(`URL: ${base}/board?q=platform`);
  expect(r.text).toContain('"Apply now" was not clicked');
  expect(hits).not.toContain("/applied");
});

test.skipIf(skip)("reads a board shown in a frame", async () => {
  expect((await read({ url: `${base}/framed` })).text).toContain("Platform Engineer");
});

test.skipIf(skip)("reports a refusal, and can't reach this computer", async () => {
  expect((await read({ url: `${base}/limited` })).text).toContain("refused this page (HTTP 429)");
  expect((await read({ url: secretUrl })).error).toBe(true);
  expect((await read({ url: "file:///C:/Windows/win.ini" })).error).toBe(true);
  expect((await read({ url: `${base}/nosy` })).text).toContain("blocked");
  expect((await read({ url: `${base}/away` })).text).not.toContain("router password");
  expect(hits).not.toContain("secret");
}, 90_000);
