import { db } from './db.js';
import { milestones, type AnalyticsJob, type StatusChange } from '../shared/analytics.js';

/** Every job with when it was applied to, answered, interviewed for and offered. Duplicates are left out. */
export function analyticsJobs({ personId }: { personId?: number } = {}): AnalyticsJob[] {
  const mine = personId != null ? ' AND jobs.person_id = ?' : '';
  const params = personId != null ? [personId] : [];
  const changes = new Map<number, StatusChange[]>();
  for (const { job_id, ...change } of db.prepare(`SELECT h.job_id, h.status, h.changed_at, h.estimated FROM job_status_history h
    JOIN jobs ON jobs.id = h.job_id WHERE jobs.status != 'Duplicate'${mine} ORDER BY h.changed_at, h.id`).all(...params) as any[]) {
    if (!changes.has(job_id)) changes.set(job_id, []);
    changes.get(job_id)!.push(change);
  }
  return (db.prepare(`SELECT id, date_found, status, rejection_reason, referred_by, via_recruiter FROM jobs WHERE status != 'Duplicate'${mine}`).all(...params) as any[])
    .map(j => ({ ...j, ...milestones(changes.get(j.id) ?? []) }));
}
