import { apiUrl } from './desktop.js';

async function request(url, options: RequestInit = {}) {
  const res = await fetch(apiUrl(url), {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

export const fetchJobs = (personId) =>
  request('/api/jobs' + (personId ? `?person=${personId}` : ''));
export const fetchStats = (personId) =>
  request('/api/stats' + (personId ? `?person=${personId}` : ''));
export const fetchAnalytics = (personId) =>
  request('/api/analytics' + (personId ? `?person=${personId}` : ''));
export const fetchMissingSkills = () => request('/api/missing-skills');
export const fetchPeople = () => request('/api/people');
export const addPerson = (name) =>
  request('/api/people', { method: 'POST', body: JSON.stringify({ name }) });
export const removePerson = (id) => request(`/api/people/${id}`, { method: 'DELETE' });
export const fetchJob = (id) => request(`/api/jobs/${id}`);
export const addJob = (job) =>
  request('/api/jobs', { method: 'POST', body: JSON.stringify(job) });
export const updateJob = (id, fields) =>
  request(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const deleteJob = (id) =>
  request(`/api/jobs/${id}`, { method: 'DELETE' });
// A company's favorite / not_interested flags are per person, so company
// calls carry the selected person (the server pins a user to their own).
export const fetchCompanies = (personId) =>
  request('/api/companies' + (personId ? `?person=${personId}` : ''));
// Creates a company before any of its jobs are tracked; fields: { name, ...profile }.
export const addCompany = (fields, personId) =>
  request('/api/companies' + (personId ? `?person=${personId}` : ''), { method: 'POST', body: JSON.stringify(fields) });
export const updateCompany = (name, fields, personId) =>
  request(`/api/company?name=${encodeURIComponent(name)}${personId ? `&person=${personId}` : ''}`, { method: 'PATCH', body: JSON.stringify(fields) });
// Has Claude research a company on the web (slow — a minute or two). Resolves
// to proposed field values + a briefing; nothing is saved until the caller
// applies it with updateCompany.
export const researchCompany = (name) =>
  request(`/api/company/research?name=${encodeURIComponent(name)}`, { method: 'POST', body: '{}' });
// Stores a copy of a dropped File on the server machine (local-only app);
// resolves to { path, url } of the stored copy.
export const uploadPosting = (file) =>
  request(`/api/upload-posting?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
  });
// Has Claude read a job posting (a stored file:// URL or an http(s) page) and
// propose the add-job form's fields (slow — tens of seconds). Nothing about
// the job is saved; a company the posting names that isn't tracked yet is
// added and researched in the background (company_status: 'created').
export const researchJob = (url, personId) =>
  request('/api/job/research' + (personId ? `?person=${personId}` : ''), { method: 'POST', body: JSON.stringify({ url }) });
// Whether an AI provider in Settings → AI is ready (for AI-backed actions).
export const fetchAiStatus = () => request('/api/ai-status');

// ---- Contacts (recruiters, hiring managers, interviewers) ----
export const fetchContacts = (company?) =>
  request('/api/contacts' + (company ? `?company=${encodeURIComponent(company)}` : ''));
export const addContact = (fields) =>
  request('/api/contacts', { method: 'POST', body: JSON.stringify(fields) });
export const updateContact = (id, fields) =>
  request(`/api/contacts/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const deleteContact = (id) =>
  request(`/api/contacts/${id}`, { method: 'DELETE' });

// ---- Interviews (the Interviews page for one job) ----
// The page's data: { job, company, interviews: [{ ..., attendees, questions }], types }.
export const fetchJobInterviews = (jobId) => request(`/api/jobs/${jobId}/interviews`);
// Whether the job's posting is still open: { status: 'open' | 'closed' | 'unknown', note }. Slow (up
// to a minute) when it was last checked over 12 hours ago. A closed job is set to No Longer Available.
export const checkAvailability = (jobId) => request(`/api/jobs/${jobId}/availability`, { method: 'POST', body: '{}' });
// Has Claude read the job's posting and save its summary, expectations, work mode and travel (slow,
// up to a minute or so). Resolves to the updated job.
export const summarizeJob = (jobId) => request(`/api/jobs/${jobId}/summarize`, { method: 'POST', body: '{}' });
export const fetchApplicationPrompt = (jobId) => request(`/api/job/application-prompt?job=${jobId}`);
// The application queue: { queue: [{ job_id, title, company, status, note }], command }.
export const fetchApplicationQueue = (personId) => request(`/api/application-queue?person=${personId}`);
// earlierIds: jobs picked together with these that were queued before them.
export const startApplications = (personId, jobIds, earlierIds: number[] = []) =>
  request(`/api/application-queue?person=${personId}`, { method: 'POST', body: JSON.stringify({ job_ids: jobIds, earlier_ids: earlierIds }) });
export const clearApplicationQueue = (personId) =>
  request(`/api/application-queue?person=${personId}`, { method: 'DELETE' });
export const fetchInterview = (id) => request(`/api/interviews/${id}`);
export const addInterview = (jobId, fields) =>
  request(`/api/jobs/${jobId}/interviews`, { method: 'POST', body: JSON.stringify(fields) });
export const updateInterview = (id, fields) =>
  request(`/api/interviews/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const deleteInterview = (id) =>
  request(`/api/interviews/${id}`, { method: 'DELETE' });
// Link another of the person's jobs that this interview also covers, or
// unlink one (the last job can't be); both resolve to the updated interview.
export const addInterviewJob = (id, jobId) =>
  request(`/api/interviews/${id}/jobs`, { method: 'POST', body: JSON.stringify({ job_id: jobId }) });
export const removeInterviewJob = (id, jobId) =>
  request(`/api/interviews/${id}/jobs/${jobId}`, { method: 'DELETE' });
// Attach an existing contact ({ contact_id }) or create one and attach it
// ({ contact: { name, ... } }); resolves to the updated interview.
export const addInterviewAttendee = (id, body) =>
  request(`/api/interviews/${id}/attendees`, { method: 'POST', body: JSON.stringify(body) });
export const removeInterviewAttendee = (id, contactId) =>
  request(`/api/interviews/${id}/attendees/${contactId}`, { method: 'DELETE' });
// Appends questions (strings, or { question, answer }); resolves to
// { added, questions } with the full list.
export const addInterviewQuestions = (id, questions, source = 'user') =>
  request(`/api/interviews/${id}/questions`, { method: 'POST', body: JSON.stringify({ questions, source }) });
export const reorderInterviewQuestions = (id, order) =>
  request(`/api/interviews/${id}/questions`, { method: 'PATCH', body: JSON.stringify({ order }) });
export const updateInterviewQuestion = (id, qid, fields) =>
  request(`/api/interviews/${id}/questions/${qid}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const deleteInterviewQuestion = (id, qid) =>
  request(`/api/interviews/${id}/questions/${qid}`, { method: 'DELETE' });
// Has Claude propose questions for the interview (slow — a minute or so).
// Resolves to { questions: [{ question, why, topic }], sources }; nothing is saved.
export const generateInterviewQuestions = (id) =>
  request(`/api/interviews/${id}/generate`, { method: 'POST', body: '{}' });
// Document-generation settings are per person.
export const fetchSettings = (personId) => request(`/api/settings?person=${personId}`);
// The desktop app reads the standard resume where it is: a chosen or dropped file is
// recorded by its real path. Resolves to { path, original_name, ...settings }.
export const uploadResumeFile = async (personId, file) => {
  const path = window.jobTracker?.pathForFile(file);
  if (!path) throw new Error('Couldn\'t read that file\'s location — choose the file again.');
  const settings = await saveSettings(personId, { resume_path: path });
  return { path, original_name: file.name, ...settings };
};
export const saveSettings = (personId, fields) =>
  request(`/api/settings?person=${personId}`, { method: 'PATCH', body: JSON.stringify(fields) });
// Generates the tailored resume + cover letter for one job. Slow (minutes) —
// two model calls happen server-side before this resolves. `instructions` is
// the candidate's optional special guidance for this application.
export const generateDocuments = (id, instructions = '') =>
  request(`/api/jobs/${id}/generate`, { method: 'POST', body: JSON.stringify({ instructions }) });
export const documentUrl = (id, kind, download?) =>
  apiUrl(`/api/document?job=${id}&kind=${kind}${download ? '&download=1' : ''}`);
// Deletes a job's documents (files + DB records) — one kind, or both when
// kind is omitted. Required before that document can be generated again.
export const deleteJobDocuments = (id, kind) =>
  request(`/api/jobs/${id}/documents${kind ? `?kind=${kind}` : ''}`, { method: 'DELETE' });
// Replaces a job's generated resume or cover letter with a hand-customized
// file; kind is 'resume' or 'cover_letter'.
export const uploadJobDocument = (id, kind, file) =>
  request(`/api/jobs/${id}/document?kind=${kind}&name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
  });

// ---- Desktop: MCP connections ----
export const fetchMcpStatus = () => request('/api/mcp/status');
export const fetchDesktopPreview = () => request('/api/mcp/desktop-preview');
export const connectMcp = (client) =>
  request('/api/mcp/connect', { method: 'POST', body: JSON.stringify({ client }) });

// ---- Desktop: AI providers ----
export const fetchProviders = (fresh = false) => request(`/api/ai/status${fresh ? '?fresh=1' : ''}`);
export const saveProviders = (providers) =>
  request('/api/ai/providers', { method: 'PUT', body: JSON.stringify({ providers }) });
export const saveProviderKey = (provider, key) =>
  request('/api/ai/key', { method: 'PUT', body: JSON.stringify({ provider, key }) });
export const fetchProviderModels = (provider) => request(`/api/ai/models?provider=${encodeURIComponent(provider)}`);

// ---- Desktop: job searches ----
export const fetchSearches = (personId?) => request(`/api/searches${personId ? `?person=${personId}` : ''}`);
export const fetchSearchRun = (id) => request(`/api/searches/${id}`);
// With company, searches only that one.
export const runSearchNow = (personId, company?) =>
  request('/api/searches/run', { method: 'POST', body: JSON.stringify({ person_id: personId, company }) });
export const cancelSearch = (id) => request(`/api/searches/${id}/cancel`, { method: 'POST' });
export const openSearchTranscript = (id) => request(`/api/searches/${id}/transcript`, { method: 'POST' });
export const fillSearchFields = (text) =>
  request('/api/searches/fill-fields', { method: 'POST', body: JSON.stringify({ text }) });

// The setup wizard's draft from the person's saved resume (slow). Nothing is saved.
/** current: the answers on screen, which may not be saved yet, for the AI to improve on. */
export const draftFromResume = (personId, current) =>
  request('/api/searches/draft-from-resume', { method: 'POST', body: JSON.stringify({ person_id: personId, current }) });
/** Conflicts among the answers on screen (current) and with the saved resume (slow). Nothing is saved. */
export const analyzeSearch = (personId, current) =>
  request('/api/searches/analyze', { method: 'POST', body: JSON.stringify({ person_id: personId, current }) });

// ---- Desktop: the setup wizard ----
export const fetchSetup = () => request('/api/setup');
export const saveSetup = (patch) => request('/api/setup', { method: 'PUT', body: JSON.stringify(patch) });
export const checkResume = (path) => request('/api/setup/check-resume', { method: 'POST', body: JSON.stringify({ path }) });

// ---- Desktop: app settings ----
export const fetchAppSettings = () => request('/api/app-settings');
export const saveAppSettings = (patch) => request('/api/app-settings', { method: 'PUT', body: JSON.stringify(patch) });

// ---- Desktop: data folder ----
export const fetchDataInfo = () => request('/api/data');
export const openDataFolder = () => request('/api/data/open', { method: 'POST' });
export const backupData = () => request('/api/data/backup', { method: 'POST' });
// Returns { confirm: folder } when it would replace data: ask, then call again with that folder.
export const importData = (confirmed?: string) => request('/api/data/import', { method: 'POST', body: JSON.stringify({ confirmed }) });
export const fillLogos = (apply) => request('/api/data/logos', { method: 'POST', body: JSON.stringify({ apply }) });

// ---- Desktop: skills and updates ----
export const fetchSkills = () => request('/api/skills');
export const customizeSkill = (name) => request(`/api/skills/${name}/customize`, { method: 'POST' });
export const resetSkill = (name) => request(`/api/skills/${name}/reset`, { method: 'POST' });
export const fetchUpdateState = () => request('/api/update');
export const checkForUpdates = () => request('/api/update/check', { method: 'POST' });
export const fetchWhatsNew = () => request('/api/whats-new');
export const markWhatsNewSeen = () => request('/api/whats-new/seen', { method: 'POST' });

// ---- Desktop: email monitoring ----
// { accounts, minutes, minuteChoices, microsoftClientId, signIn }; signIn is an Outlook sign-in under way.
export const fetchEmailSettings = (personId) => request(`/api/email?person=${personId}`);
export const saveEmailSettings = (personId, patch) => request(`/api/email?person=${personId}`, { method: 'PUT', body: JSON.stringify(patch) });
export const connectGmail = (personId, address, password) =>
  request(`/api/email/gmail?person=${personId}`, { method: 'POST', body: JSON.stringify({ address, password }) });
export const connectOutlook = (personId) => request(`/api/email/outlook?person=${personId}`, { method: 'POST' });
export const cancelOutlook = () => request('/api/email/outlook', { method: 'DELETE' });
export const checkEmail = (accountId, again = false) => request(`/api/email/${accountId}/check`, { method: 'POST', body: JSON.stringify({ again }) });
export const disconnectEmail = (accountId) => request(`/api/email/${accountId}`, { method: 'DELETE' });
// query: "job=<id>" for a job's history, "person=<id>" for all of a person's.
export const fetchJobEmails = (query) => request(`/api/job-emails?${query}`);
/** jobs: the ids of those an email is most likely about, likeliest first. assumed: the one to choose beforehand, and why. */
export const fetchSuggestedJobs = (id) => request(`/api/job-emails/${id}/suggested-jobs`);
export const verifyEmail = (id, fields) => request(`/api/job-emails/${id}/verify`, { method: 'POST', body: JSON.stringify(fields) });
export const dismissEmail = (id) => request(`/api/job-emails/${id}/dismiss`, { method: 'POST' });
export const restoreEmail = (id) => request(`/api/job-emails/${id}/restore`, { method: 'POST' });
