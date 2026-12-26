// Salaries as text and as ranges, shared by the database, the assistant and its panel.

export interface PayRange {
  min: number | null;
  max: number | null;
}

// Best-effort parse of a salary string into annual min/max dollar amounts.
// Returns { min, max } with nulls when nothing trustworthy can be extracted
// (hourly rates, "Competitive", etc.) so callers fall back to the raw string.
export function parseSalary(text): PayRange {
  if (!text) return { min: null, max: null };
  // "401(k)" would otherwise parse as $401,000; non-annual rates would be nonsense.
  const s = String(text).replace(/401\s*\(?k\)?/gi, '');
  if (/(per|\/)\s*(hour|hr|day|week|wk|month|mo)\b/i.test(s) || /\b(hourly|daily|weekly|monthly)\b/i.test(s)) {
    return { min: null, max: null };
  }
  const tokens = [...s.matchAll(/(\$)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*([kK]\b)?/g)].map(m => ({
    flagged: Boolean(m[1] || m[3]), // had a "$" prefix or "k" suffix
    value: parseFloat(m[2].replace(/,/g, '')) * (m[3] ? 1000 : 1)
  }));
  let values = tokens.filter(t => t.flagged).map(t => t.value);
  // Once one credible annual figure exists, rescue shorthand like the "$120"
  // in "$120 - $150K" (and bare numbers such as the "120" in "120-150K").
  if (values.some(v => v >= 10_000)) {
    values.push(...tokens.filter(t => !t.flagged).map(t => t.value));
    values = values.map(v => (v >= 30 && v < 10_000 ? v * 1000 : v));
  }
  values = values.filter(v => v >= 10_000 && v <= 5_000_000);
  if (!values.length) return { min: null, max: null };
  let min: number | null = Math.min(...values);
  let max: number | null = Math.max(...values);
  if (min === max) {
    if (/\bup\s+to\b|\bmax(imum)?\b/i.test(s)) min = null;
    else if (/(\d|[kK])\s*\+/.test(s) || /\bfrom\b|\bmin(imum)?\b|\bat\s+least\b|\bstarting\b/i.test(s)) max = null;
  }
  return { min, max };
}

/** The annual amounts written in an answer: "195,000", "$195k", "190000 to 200000", or just "195". */
export function salaryAmounts(text: string): number[] {
  const bare = /^\s*\$?\s*(\d{2,3})\s*$/.exec(text);
  if (bare) return [Number(bare[1]) * 1000];
  return [...text.matchAll(/(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b)?/gi)]
    .map(m => parseFloat(m[1]!.replace(/,/g, '')) * (m[2] ? 1000 : 1))
    .filter(v => v >= 10_000 && v <= 5_000_000);
}

/** The first "from – to" range written in a text, such as a question that quotes the posting. */
export function rangeIn(text: string): PayRange | null {
  const amount = '\\$?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d{5,}|\\d{2,3}(?:\\.\\d+)?\\s*k)';
  const m = new RegExp(`${amount}\\s*(?:-|–|—|to)\\s*${amount}`, 'i').exec(text);
  const [min, max] = m ? salaryAmounts(m[0]) : [];
  return min != null && max != null && min <= max ? { min, max } : null;
}

export const dollars = (n: number) => '$' + Math.round(n).toLocaleString('en-US');

export function rangeText({ min, max }: PayRange): string {
  if (min != null && max != null) return min === max ? dollars(min) : `${dollars(min)} to ${dollars(max)}`;
  return max != null ? `up to ${dollars(max)}` : min != null ? `from ${dollars(min)}` : '';
}

/** One sentence for each amount that is above or below a range the posting states. */
export function salaryProblems(amounts: number[], ranges: PayRange[]): string[] {
  const found = ranges.flatMap(r => amounts.flatMap(n => {
    if (r.max != null && n > r.max) return [`${dollars(n)} is ${dollars(n - r.max)} above the posted range (${rangeText(r)}).`];
    if (r.min != null && n < r.min) return [`${dollars(n)} is ${dollars(r.min - n)} below the posted range (${rangeText(r)}).`];
    return [];
  }));
  return [...new Set(found)];
}
