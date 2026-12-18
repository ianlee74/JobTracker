import { listJobs, getPerson } from './db.js';

// The app never sends email itself — it composes the message (recipient,
// subject, HTML and plain-text bodies) and the caller sends it through their
// own mail client, or Claude sends it via a connected email tool.

// There is no server any more, so the digest has no feedback links: the candidate replies
// to the email instead, naming each job by its number.

function esc(s) {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s ?? '').replace(/[&<>"']/g, c => map[c]!);
}

// Candidate-facing posting link: http(s) URLs as they are. A posting saved as a local file
// can't be opened from the email, so it gets no link.
function postingLink(job) {
  return /^https?:/i.test(job.url) ? job.url : '';
}

// The "why this fits you" line: the fit field when the tracker has one,
// otherwise a modest line built from the job's own facts — never invented.
function fitSummary(job) {
  if (job.fit?.trim()) return job.fit.trim();
  const kind = [job.level, job.category].filter(Boolean).join(' ');
  return kind ? `A ${kind} opening at ${job.company}.` : `See the posting for details.`;
}

function metaLine(job) {
  return [job.company, job.level, job.category, job.salary].filter(s => s?.trim()).join(' · ');
}

function jobHtml(job) {
  const link = postingLink(job);
  const title = link
    ? `<a href="${esc(link)}" style="color:#1a4d8f;text-decoration:none;">${esc(job.title)}</a>`
    : esc(job.title);
  return `
  <div style="margin:0 0 20px;padding:14px 16px;border:1px solid #ddd;border-radius:8px;">
    <div style="font-size:12px;color:#777;margin-bottom:2px;">Job #${job.id} · found ${esc(job.date_found)}</div>
    <div style="font-size:16px;font-weight:600;margin-bottom:2px;">
      ${title}
    </div>
    <div style="font-size:13px;color:#444;margin-bottom:8px;">${esc(metaLine(job))}</div>
    <div style="font-size:14px;color:#222;"><strong>Why it looks like a fit:</strong> ${esc(fitSummary(job))}</div>
  </div>`;
}

function jobText(job) {
  const link = postingLink(job);
  return [
    `Job #${job.id}: ${job.title}`,
    `  ${metaLine(job)}`,
    ...(link ? [`  Posting:     ${link}`] : []),
    `  Why it fits: ${fitSummary(job)}`
  ].join('\n');
}

// Compose the Interested-jobs digest email for one person. (`baseUrl` is accepted for
// compatibility and ignored: there are no links back to the app.)
export function composeInterestedEmail({ personId }: any = {}) {
  const person = getPerson(personId);
  if (!person) throw new Error(`No person with id "${personId}"`);
  if (!person.email?.trim()) {
    throw new Error(`${person.name} has no email address — set it in Settings (⚙) or via update_person first.`);
  }
  const jobs = listJobs({ personId: person.id, status: 'Interested', excludeNotInterestedCompanies: true });
  if (!jobs.length) throw new Error(`${person.name} has no jobs in "Interested" status.`);

  const n = jobs.length;
  const subject = `${n} job opportunit${n === 1 ? 'y' : 'ies'} for you — please review`;
  const intro = `Here ${n === 1 ? 'is the opportunity' : `are the ${n} opportunities`} currently marked "Interested" for you. Please reply and tell me, for each one, whether you've applied, are still interested, or aren't interested (and why).`;
  const replyHint = `Mention each job's number in your reply — for example: "Job #${jobs[0].id}: applied" or "Job #${jobs[0].id}: not interested — salary too low".`;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;color:#222;">
  <p style="font-size:15px;">Hi ${esc(person.name)},</p>
  <p style="font-size:14px;">${esc(intro)}</p>
${jobs.map(j => jobHtml(j)).join('\n')}
  <p style="font-size:13px;color:#555;">${esc(replyHint)}</p>
  <p style="font-size:12px;color:#999;">Sent from your local JobTracker.</p>
</div>`;

  const text = [
    `Hi ${person.name},`,
    '',
    intro,
    '',
    jobs.map(j => jobText(j)).join('\n\n'),
    '',
    replyHint
  ].join('\n');

  return {
    to: person.email.trim(),
    person_id: person.id,
    person_name: person.name,
    subject,
    html,
    text,
    job_count: n,
    jobs: jobs.map(j => ({ id: j.id, title: j.title, company: j.company }))
  };
}
