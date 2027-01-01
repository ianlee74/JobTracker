import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "vitest";
import { DEFAULT_THEME, THEMES, normalizeTheme } from "../src/core/config.js";
import { STATUSES, HIDDEN_STATUSES, STATUS_COLORS } from "../src/renderer/constants.js";

const renderer = path.join(__dirname, "..", "src", "renderer");
const read = (f: string) => fs.readFileSync(path.join(renderer, f), "utf8").replace(/\r\n/g, "\n");
const styles = read("styles.css");

// The palette is the first `:root { … }` (dark) and the `@media (prefers-color-scheme: light)` block.
const darkBlock = styles.match(/^:root \{\n([\s\S]*?)\n\}/m)![1];
const lightMedia = styles.match(/^@media \(prefers-color-scheme: light\) \{\n([\s\S]*?)\n\}\n/m)![0];
const vars = (block: string) =>
  Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const dark = vars(darkBlock);
const light = vars(lightMedia);
const NOT_COLOURS = ["title-font", "body-font", "body-weight"];

const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b(?![-\w])/g;

/** Colours that read well on both palettes, so they may stay literal in the rules. */
const NEUTRAL = new Set([
  "white", "#fff", "#10223a", "#f2f6ff", "#0009", // text on bright badges / the primary colour, overlays
  "#16a34a", "#dc2626", "#d97706", "#a16207", "#f59e0b", "#6b7280", "#e81123", // status reds, ambers, greens
  "#fee2e2", "#991b1b", "#fca5a5", "#fef3c7", "#92400e", // error banner, flag badge
  "rgba(0, 0, 0, 0.12)", "rgba(0, 0, 0, 0.45)",
  "rgba(37, 99, 235, 0.04)", "rgba(37, 99, 235, 0.06)", "rgba(37, 99, 235, 0.08)", "rgba(37, 99, 235, 0.16)", "rgba(37, 99, 235, 0.3)",
  "rgba(220, 38, 38, 0.08)", "rgba(127, 127, 127, 0.15)", "rgba(127, 127, 127, 0.12)",
  "rgba(105, 186, 255, 0.14)", "rgba(105, 186, 255, 0.10)", "rgba(105, 186, 255, 0.12)",
]);

function luminance(hex: string) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("theme setting", () => {
  test("unknown or missing values fall back to Match system", () => {
    assert.deepEqual(THEMES, ["system", "light", "dark"]);
    assert.equal(DEFAULT_THEME, "system");
    for (const t of THEMES) assert.equal(normalizeTheme(t), t);
    for (const bad of [undefined, null, "", "Dark", "blue", 1]) assert.equal(normalizeTheme(bad), "system");
  });

  test("window backgrounds match each palette's --bg", () => {
    const main = fs.readFileSync(path.join(renderer, "..", "main", "theme.ts"), "utf8");
    const m = main.match(/BACKGROUND = \{ dark: "(#\w+)", light: "(#\w+)" \}/)!;
    assert.equal(m[1], dark.bg);
    assert.equal(m[2], light.bg);
  });
});

describe("palettes", () => {
  test("the light palette overrides every dark colour, and adds none", () => {
    const darkColours = Object.keys(dark).filter((k) => !NOT_COLOURS.includes(k)).sort();
    assert.deepEqual(Object.keys(light).sort(), darkColours);
    assert.match(lightMedia, /color-scheme: light;/);
  });

  test("Dark keeps the redesign's colours", () => {
    assert.deepEqual(
      [dark.bg, dark.card, dark.border, dark.text, dark["text-muted"], dark.accent, dark.heading, dark.primary, dark["active-bg"], dark.highlight],
      ["#101d32", "#16253e", "#30435d", "#c1cfe3", "#a1b4cf", "#69baff", "#dae5f6", "#2469d7", "#1a3968", "#53c4ff"],
    );
  });

  test("light text is readable (WCAG AA)", () => {
    for (const bg of ["bg", "card", "list-bg", "rail-bg", "thead-bg", "active-bg", "hover-bg"]) {
      for (const fg of ["text", "text-muted", "heading", "accent"]) {
        const c = contrast(light[fg], light[bg]);
        assert.ok(c >= 4.5, `--${fg} on --${bg}: ${c.toFixed(2)}`);
      }
    }
    for (const fg of ["danger-text", "run-failed", "run-warn", "flash-text"]) {
      const c = contrast(light[fg], light.card);
      assert.ok(c >= 4.5, `--${fg} on --card: ${c.toFixed(2)}`);
    }
    assert.ok(contrast(light["notice-text"], light["notice-bg"]) >= 4.5, "notice");
  });

  test("secondary buttons are readable, and calmer than the primary", () => {
    for (const p of [dark, light]) {
      for (const bg of ["secondary", "secondary-hover"]) {
        const c = contrast(p["secondary-text"], p[bg]);
        assert.ok(c >= 4.5, `--secondary-text on --${bg}: ${c.toFixed(2)}`);
      }
      const danger = contrast(p["danger-text"], p.secondary);
      assert.ok(danger >= 4.5, `--danger-text on --secondary: ${danger.toFixed(2)}`);
      assert.notEqual(p.secondary, p.primary);
    }
  });

  test("every status has a colour in both palettes, readable on light cards", () => {
    for (const s of [...STATUSES, ...HIDDEN_STATUSES]) {
      const v = STATUS_COLORS[s];
      assert.ok(v, `no colour for ${s}`);
      const name = v.match(/^var\(--([\w-]+)\)$/)![1];
      assert.ok(dark[name] && light[name], `--${name} missing from a palette`);
      const c = contrast(light[name], light.card);
      assert.ok(c >= 4.5, `${s} on a light card: ${c.toFixed(2)}`);
    }
  });
});

test("rules use theme variables, not dark-only colour literals", () => {
  const sheets = {
    "styles.css": styles.replace(darkBlock, "").replace(lightMedia, ""),
    "jobs.css": read("jobs.css"),
    "titlebar.css": read("titlebar.css"),
  };
  const stray: string[] = [];
  for (const [file, css] of Object.entries(sheets)) {
    css.split("\n").forEach((line, i) => {
      if (/@media.*prefers-color-scheme/.test(line)) stray.push(`${file}:${i + 1} prefers-color-scheme outside the palette`);
      for (const lit of line.match(COLOUR_LITERAL) || []) {
        if (!NEUTRAL.has(lit)) stray.push(`${file}:${i + 1} ${lit}`);
      }
    });
  }
  assert.deepEqual(stray, [], "add a palette variable for these (or, if it reads well on both, to NEUTRAL)");
});
