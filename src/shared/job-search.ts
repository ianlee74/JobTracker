/** Finding a job by what the person types, the same way employers' emails are matched to companies. */

/** Lower case, no accents or punctuation, single spaces. */
export const plain = (text: unknown): string => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The jobs whose company and title have every word typed, or that have it as their number. Those
 * whose company starts with it come first, and words that only match inside a longer one come last.
 */
export function searchJobs<T extends { id: number; company: string; title: string }>(jobs: T[], query: string): T[] {
  const q = plain(query);
  if (!q) return [];
  const words = q.split(' ');
  const rank = (job: T) => {
    const company = plain(job.company);
    const text = ` ${company} ${plain(job.title)}`;
    if (!words.every(w => text.includes(w) || w === String(job.id))) return -1;
    if (company.startsWith(q)) return 0;
    if (company.includes(q)) return 1;
    return words.every(w => text.includes(` ${w}`) || w === String(job.id)) ? 2 : 3;
  };
  return jobs.map(job => ({ job, rank: rank(job) })).filter(r => r.rank >= 0).sort((a, b) => a.rank - b.rank).map(r => r.job);
}
