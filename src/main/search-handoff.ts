/**
 * How a `--run-search <person>` start (the Windows task) hands its search to an app that is
 * already open. The second start sends the person id as the single-instance lock's
 * additionalData, because the argv the open app gets in `second-instance` has been rebuilt by
 * Chromium: switches first, its own switches added, positional arguments last, so
 * `--run-search 1` arrives as `--run-search --allow-file-access-from-files … 1`.
 * No Electron imports, so it can be unit tested.
 */

const toId = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** The person id in an argv: `--run-search <id>` or `--run-search=<id>`. */
export function searchArg(args: readonly string[]): number | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--run-search=")) return toId(a.slice("--run-search=".length));
    if (a === "--run-search") return toId(args[i + 1]);
  }
  return null;
}

/** What a start sends the open app as additionalData. */
export function handoffData(args: readonly string[]): { runSearch?: number } {
  const id = searchArg(args);
  return id ? { runSearch: id } : {};
}

/**
 * The person whose search a second start asked for: its additionalData, or (for a start that
 * sent none) the argv Chromium passed on, which still parses when the id is joined with `=`.
 */
export function handoffPersonId(data: unknown, args: readonly string[]): number | null {
  const fromData = data && typeof data === "object" ? toId((data as { runSearch?: unknown }).runSearch) : null;
  return fromData ?? searchArg(args);
}
