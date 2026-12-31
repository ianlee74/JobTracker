import { getJob, getPerson, listJobs, normalizePostingSkills, normalizeWorkMode, parseQuestions, updateJob } from './db.js';
import { generateDocument, loadSkill, postingContext, resumeContentBlock } from './generate.js';
import { aiReady } from '../providers/index.js';
import { criteriaLines, normalizeCriteria } from '../shared/search-criteria.js';

// A job's summary: what it is in a sentence or two, the expectations that are unusual or don't
// match the person, whether it is remote, hybrid or on-site, its travel, and the skills it asks for. A search fills these
// in as it adds a job (add_jobs); this reads the posting again for jobs that don't have them,
// following the `summarize-job` skill. Nothing is saved unless the posting could be read.

const SKILL = 'summarize-job';

/** The model's reply as the job's fields; throws when it couldn't read the posting. */
export function parseSummary(text: string) {
  const str = (v) => (typeof v === 'string' ? v.replace(/<\/?cite\b[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '');
  let parsed;
  try {
    parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    throw new Error('The summary reply was not in the expected format. Try again.');
  }
  if (parsed.readable === false) throw new Error(str(parsed.problem) || "The posting couldn't be read.");
  const summary = str(parsed.summary);
  if (!summary) throw new Error('The reply had no summary. Try again.');
  return {
    summary,
    expectations: parseQuestions(Array.isArray(parsed.expectations) ? parsed.expectations.map(str) : []),
    work_mode: normalizeWorkMode(str(parsed.work_mode)),
    travel: str(parsed.travel),
    posting_skills: normalizePostingSkills(Array.isArray(parsed.skills) ? parsed.skills.map(str) : [])
  };
}

async function write(job) {
  const posting: any = await postingContext(job);
  if (!posting.block && !posting.tools) throw new Error(posting.note.replace(/; tailor from the job details above\.$/, '.'));
  const person = getPerson(job.person_id);
  const blocks = posting.block ? [posting.block] : [];
  if (person.resume_path) {
    // The summary is still worth having when the resume can't be read.
    try {
      blocks.push(await resumeContentBlock(person));
    } catch (err) {
      console.error(`[summary] job ${job.id}: ${err.message}`);
    }
  }
  const { must } = criteriaLines(normalizeCriteria(person.search_criteria));
  const requirements = [...must.map(line => `- ${line}`), person.search_requirements?.trim()].filter(Boolean).join('\n');
  const skill = await loadSkill(SKILL);
  const text = await generateDocument({
    contextBlocks: blocks,
    tools: posting.tools && [...posting.tools, { type: 'web_search_20260209', name: 'web_search', max_uses: 3 }],
    model: skill.model,
    system: skill.instructions,
    instruction: [
      `Title: ${job.title}`,
      `Company: ${job.company}`,
      `Posting URL: ${job.url}`,
      person.search_profile?.trim() && `\n# The person's profile\n\n${person.search_profile.trim()}`,
      requirements && `\n# The person's hard requirements\n\n${requirements}`
    ].filter(Boolean).join('\n'),
    what: 'to summarize this job'
  });
  const fields = parseSummary(text);
  // Reading takes a while: the job may have been deleted or pointed at another posting meanwhile.
  if (getJob({ id: job.id })?.url !== job.url) throw new Error('The job changed while its posting was being read. Try again.');
  return updateJob({ id: job.id }, fields);
}

// One at a time per job: the button and the assistant can ask for the same one.
const writing = new Map<number, Promise<any>>();

/** Reads the job's posting and saves its summary. Resolves to the updated job. */
export async function summarizeJob(id: number) {
  const job = getJob({ id });
  if (!job) throw new Error('Job not found');
  let work = writing.get(id);
  if (!work) {
    work = write(job).finally(() => writing.delete(id));
    writing.set(id, work);
  }
  return work;
}

/** Jobs read per call. Each takes up to a minute or so, and MCP clients give up on long calls. */
export const SUMMARIES_PER_CALL = 3;

/**
 * Summarizes the first few of the given jobs, or of a person's jobs with these statuses, and says
 * which are left for the next call. Jobs that have a summary are passed over unless refresh is set.
 */
export async function summarizeJobs({ personId, jobIds, status, refresh = false }: { personId?: number; jobIds?: number[]; status?: string[]; refresh?: boolean }) {
  if (!jobIds?.length && !status?.length) throw new Error('Say which jobs: job_ids, or a status');
  if (!jobIds?.length && personId == null) throw new Error('Say whose jobs: person');
  const jobs = jobIds?.length
    ? [...new Set(jobIds)].map(id => {
      const job = getJob({ id });
      if (!job || (personId != null && job.person_id !== personId)) throw new Error(`No job with id ${id}${job ? ' for this person' : ''}`);
      return job;
    })
    : listJobs({ personId, status, excludeNotInterestedCompanies: true });
  const due = jobs.filter(job => refresh || !job.summary);
  if (due.length && !(await aiReady())) throw new Error("AI isn't configured. Turn on a provider in Settings → AI.");
  const summarized: any[] = [];
  const failed: any[] = [];
  await Promise.all(due.slice(0, SUMMARIES_PER_CALL).map(async ({ id, title, company }) => {
    try {
      const { summary, expectations, work_mode, travel, posting_skills } = await summarizeJob(id);
      summarized.push({ id, title, company, summary, expectations, work_mode, travel, posting_skills });
    } catch (err) {
      failed.push({ id, title, company, reason: err.message });
    }
  }));
  return { summarized, failed, already_had_one: jobs.length - due.length, remaining_job_ids: due.slice(SUMMARIES_PER_CALL).map(job => job.id) };
}
