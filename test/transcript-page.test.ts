import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { transcriptPage } from "../src/search/transcript-page.js";
import { splitLinks } from "../src/shared/links.js";

const hrefs = (text: string) => splitLinks(text).filter((p) => p.href).map((p) => p.href);

describe("splitLinks", () => {
  test("finds addresses without the text around them", () => {
    assert.deepEqual(hrefs("See https://a.example/jobs/1, (https://b.example/x). Or HTTP://c.example?a=1&b=2!"), [
      "https://a.example/jobs/1", "https://b.example/x", "HTTP://c.example?a=1&b=2",
    ]);
    assert.deepEqual(hrefs("https://a.example/wiki/Job_(role)"), ["https://a.example/wiki/Job_(role)"]);
  });

  test("stops at JSON quoting inside a string", () => {
    assert.deepEqual(hrefs('{"url":"https://a.example/1","n":"https://b.example/2\\nnext"}'), ["https://a.example/1", "https://b.example/2"]);
  });

  test("links only web addresses, and keeps all the text", () => {
    assert.deepEqual(hrefs("javascript:alert(1) file:///c:/x https:// mailto:a@b.example"), []);
    for (const t of ["", "none", "https://a.example", "x https://a.example. y https://b.example"]) {
      assert.equal(splitLinks(t).map((p) => p.text).join(""), t);
    }
  });
});

describe("transcriptPage", () => {
  test("shows each event with its addresses as links", () => {
    const html = transcriptPage(
      [
        { type: "assistant", message: { content: [{ type: "text", text: "Found it:\nhttps://a.example/jobs?id=1&x=2" }] } },
        { type: "tool_result", name: "fetch_url", isError: false, text: '{"url":"https://b.example/2"}' },
      ].map((e) => JSON.stringify(e)).join("\n") + "\n",
      "Ann's search",
    );
    assert.equal(html.match(/<section>/g)!.length, 2);
    assert.ok(html.includes('<a href="https://a.example/jobs?id=1&amp;x=2" target="_blank" rel="noopener noreferrer">https://a.example/jobs?id=1&amp;x=2</a>'));
    assert.ok(html.includes('<a href="https://b.example/2"'));
    assert.ok(html.includes("<h2>tool_result · fetch_url</h2>"));
  });

  test("escapes page text, and keeps lines that aren't JSON", () => {
    const html = transcriptPage(`${JSON.stringify({ type: "<img src=x>", text: '<script>alert(1)</script>' })}\n{"type":"assist https://a.example`, "<b>");
    assert.ok(!/<script|<img|<b>/.test(html));
    assert.ok(html.includes('{&quot;type&quot;:&quot;assist <a href="https://a.example"'));
  });
});
