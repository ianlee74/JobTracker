import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RAIL_HIDDEN_KEY, RAIL_MODE_KEY, parseRailHidden, parseRailMode, resolveSettingsSection, type RailMode } from './chrome';
import { TITLEBAR_SLOT_END, TITLEBAR_SLOT_START } from './TitleBar';
import { clearApplicationQueue, fetchApplicationQueue, startApplications, fetchJobs, fetchStats, fetchCompanies, fetchMissingSkills, fetchPeople, fetchAiStatus, fetchSetup, fetchContacts, fetchJob, removePerson, addJob, updateJob, deleteJob, addCompany, updateCompany, addContact, updateContact, deleteContact, generateDocuments, summarizeJob, uploadJobDocument, deleteJobDocuments } from './api';
import Assistant from './Assistant';
import { ReportPanel } from './ReportForm';
import { ASSISTANT_WIDTH, bulkTargets, canSelect, limitWarning, stillWantsDocs, unfinished, wantsDocs } from './bulk';
import { apiUrl, callError, desktop, onDbChanged } from './desktop';
import EmailsPage, { EmailsNotice } from './JobEmails';
import SearchesPage from './SearchesPage';
import { STATUSES, canonicalStatus, parseReasons, statusName, HIDDEN_STATUSES, STATUS_COLORS, LEVELS, REJECTION_REASONS, CUSTOM_REASONS_LIST_ID, docsReady, parseSkills, parseNames } from './constants';
import JobBrowser from './JobBrowser';
import Icon from './Icon';
import AnalyticsPage from './AnalyticsPage';
import AddJobPage, { JobForm } from './AddJobForm';
import CompanyPage from './CompanyPage';
import CompaniesPage from './CompaniesPage';
import { CompanySearchNotice, useCompanySearch } from './CompanySearch';
import ContactsPage from './ContactsPage';
import InterviewsPage from './InterviewsPage';
import SettingsPage from './SettingsPage';
import SetupWizard from './SetupWizard';
import { PERSON_STEPS, firstMissingStep } from './setup';
import GenerateForm from './GenerateForm';
import WhatsNew, { useWhatsNew } from './WhatsNew';
import { ApplicationQueue, BulkBar, BulkGeneration } from './BulkApply';

const todayStr = () => new Date().toISOString().slice(0, 10);

function daysAgoStr(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

// Numeric value for sorting: the parsed range when the server extracted one,
// else a best-effort scrape of strings like "$275,000 - $375,000".
function salaryValue(job) {
  if (job.salary_max != null || job.salary_min != null) return job.salary_max ?? job.salary_min;
  const nums = (job.salary || '').match(/\$[\d,]+/g);
  if (!nums) return -1;
  return Math.max(...nums.map(n => Number(n.replace(/[$,]/g, ''))));
}

const COMPARATORS = {
  id: (a, b) => a.id - b.id,
  date_found: (a, b) => a.date_found.localeCompare(b.date_found),
  title: (a, b) => a.title.localeCompare(b.title),
  company: (a, b) => a.company.localeCompare(b.company),
  category: (a, b) => (a.category || '').localeCompare(b.category || ''),
  salary: (a, b) => salaryValue(a) - salaryValue(b),
  status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
  level: (a, b) => {
    const ia = LEVELS.indexOf(a.level);
    const ib = LEVELS.indexOf(b.level);
    // Known levels in ladder order; unknown custom values after, alphabetically.
    if (ia === -1 && ib === -1) return (a.level || '').localeCompare(b.level || '');
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  }
};

const MAIN_STAGES = ['new', 'Interested', 'Applied', 'Interviewing', 'Offer'];

const FILTERS_STORAGE_KEY = 'jobtracker.viewFilters';
const PERSON_STORAGE_KEY = 'jobtracker.person';

const DEFAULT_FILTERS = {
  statusFilters: [],
  levelFilter: '',
  textFilter: '',
  dateFilter: 'any',
  customDate: null, // null = today at load time
  showNotInterested: false,
  emailsToVerify: false,
  sort: { key: 'date_found', dir: 'desc' }
};

// Saved view state from a previous session, sanitized against stale or
// hand-edited values so a bad localStorage entry can't break the UI.
function loadSavedFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_STORAGE_KEY) || '{}');
    return {
      statusFilters: Array.isArray(saved.statusFilters)
        ? [...new Set(saved.statusFilters.map(canonicalStatus))].filter((s): s is string => STATUSES.includes(s as string))
        : [],
      levelFilter: typeof saved.levelFilter === 'string' ? saved.levelFilter : '',
      textFilter: typeof saved.textFilter === 'string' ? saved.textFilter : '',
      dateFilter: ['any', 'today', '7d', '30d', 'day'].includes(saved.dateFilter) ? saved.dateFilter : 'any',
      customDate: /^\d{4}-\d{2}-\d{2}$/.test(saved.customDate || '') ? saved.customDate : null,
      showNotInterested: saved.showNotInterested === true,
      emailsToVerify: saved.emailsToVerify === true,
      sort: COMPARATORS[saved.sort?.key]
        ? { key: saved.sort.key, dir: saved.sort.dir === 'asc' ? 'asc' : 'desc' }
        : DEFAULT_FILTERS.sort
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

const DATE_FILTER_LABELS = {
  today: 'Found today',
  '7d': 'Found in last 7 days',
  '30d': 'Found in last 30 days'
};

// Removable tag for one active filter, shown in the bar next to the Filters button.
function FilterChip({ onRemove, title, children }: any) {
  return (
    <button type="button" className="filter-chip" onClick={onRemove} title={title || 'Remove this filter'}>
      {children}
      <span className="chip-x">×</span>
    </button>
  );
}

// Flyout panel holding every filter control; the bar itself only shows chips.
function FilterFlyout({
  statusFilters, onToggleStatus,
  levelFilter, setLevelFilter, levelOptions,
  dateFilter, setDateFilter, customDate, setCustomDate,
  showNotInterested, setShowNotInterested,
  emailsToVerify, setEmailsToVerify,
  activeCount
}: any) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<any>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div className="filter-flyout" ref={wrapRef}>
      <button
        type="button"
        className={`multi-select-btn ${activeCount ? 'has-selection' : ''}`}
        aria-expanded={open} onClick={() => setOpen(o => !o)}
      >
        <Icon name="filter" /> Filter{activeCount ? " (" + activeCount + ")" : ""}
      </button>
      {open && (
        <div className="filter-panel">
          <label className="checkbox-label toggle-label" title="Only jobs with an email from the employer that you haven't verified yet">
            <input
              type="checkbox"
              checked={emailsToVerify}
              onChange={e => setEmailsToVerify(e.target.checked)}
            />
            Only jobs with emails to verify
          </label>
          <div className="filter-section">
            <div className="filter-section-title">Status</div>
            <div className="filter-status-grid">
              {STATUSES.map(s => (
                <label key={s} className="multi-select-option">
                  <input
                    type="checkbox"
                    checked={statusFilters.includes(s)}
                    onChange={() => onToggleStatus(s)}
                  />
                  <span className="multi-select-dot" style={{ background: STATUS_COLORS[s] }} />
                  {statusName(s)}
                </label>
              ))}
            </div>
          </div>
          <div className="filter-section">
            <div className="filter-section-title">Level</div>
            <select value={levelFilter} onChange={e => setLevelFilter(e.target.value)}>
              <option value="">All levels</option>
              {levelOptions.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div className="filter-section">
            <div className="filter-section-title">Date found</div>
            <select value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
              <option value="any">Any time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="day">On day…</option>
            </select>
            {dateFilter === 'day' && (
              <input type="date" value={customDate} onChange={e => setCustomDate(e.target.value)} />
            )}
          </div>
          <label className="checkbox-label toggle-label" title="Include jobs from companies marked Not Interested">
            <input
              type="checkbox"
              checked={showNotInterested}
              onChange={e => setShowNotInterested(e.target.checked)}
            />
            Show companies not interested in.
          </label>
        </div>
      )}
    </div>
  );
}

export default function App() {
  // One local user, who can do everything (hosted mode's roles are gone).
  const isAdmin = true;
  // The rail drawer on narrow windows (≤1130px), opened by ☰ in the title bar.
  const [menuOpen, setMenuOpen] = useState(false);
  // Wider than 1130px: the rail sits in the grid and can be collapsed to icons or hidden.
  // The assistant panel's width, remembered on this computer; roomy: the page beside it still fits in full.
  const [assistantWidth, setAssistantWidth] = useState(() => {
    try { return Number(localStorage.getItem('jobtracker-assistant-width')) || ASSISTANT_WIDTH.standard; } catch { return ASSISTANT_WIDTH.standard; }
  });
  useEffect(() => {
    try { localStorage.setItem('jobtracker-assistant-width', String(assistantWidth)); } catch { /* not remembered */ }
  }, [assistantWidth]);
  const [roomy, setRoomy] = useState(true);
  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${1200 + assistantWidth}px)`);
    const onChange = () => setRoomy(query.matches);
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [assistantWidth]);
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1131px)').matches);
  const [railMode, setRailMode] = useState<RailMode>(() => {
    try { return parseRailMode(localStorage.getItem(RAIL_MODE_KEY)); } catch { return 'full'; }
  });
  const [railHidden, setRailHidden] = useState(() => {
    try { return parseRailHidden(localStorage.getItem(RAIL_HIDDEN_KEY)); } catch { return false; }
  });
  // The title bar's slots for App's controls (TitleBar mounts in the same commit).
  const [slots, setSlots] = useState<{ start: HTMLElement | null; end: HTMLElement | null }>({ start: null, end: null });
  // A child window (a job's edit page opened from the app) gets no app controls.
  // The Interviews page opens it with rel="noopener" (no window.opener), so a
  // window that started on ?editJob= counts too.
  const [isChildWindow] = useState(() => Boolean(window.opener) || new URLSearchParams(window.location.search).has('editJob'));
  const [selectedId, setSelectedId] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [jobs, setJobs] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [companies, setCompanies] = useState<any[]>([]);
  // Everyone the candidate deals with (recruiters, interviewers); shared
  // across people like companies are.
  const [contacts, setContacts] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  // The selected candidate; everything below (jobs, stages, settings) is scoped
  // to them. null until the people list first loads.
  const [personId, setPersonId] = useState(() => {
    const saved = Number(localStorage.getItem(PERSON_STORAGE_KEY));
    return Number.isInteger(saved) && saved > 0 ? saved : null;
  });
  // The main view: the job list, the companies list, the contacts list, or
  // the Settings page (admins only). A company page opens on top of any of
  // the lists and goes back to it.
  const [view, setView] = useState('jobs'); // jobs | companies | contacts | emails | searches | analytics | settings
  // Whether the Settings page holds unsaved edits; leaving it then asks first.
  const [settingsDirty, setSettingsDirty] = useState(false);
  // Leaving Settings with unsaved changes: what to do once the person says so (see confirmLeaveSettings).
  const [leavingSettings, setLeavingSettings] = useState<{ proceed: () => void } | null>(null);
  useEffect(() => { if (!settingsDirty) setLeavingSettings(null); }, [settingsDirty]);
  // The Settings page's current section (chrome.ts SETTINGS_SECTIONS).
  const [settingsSection, setSettingsSection] = useState<string>('profile');
  const [activeCompany, setActiveCompany] = useState<any>(null);
  // The "Add a job" page replaces the job list until the job is added or cancelled.
  const [addingJob, setAddingJob] = useState(false);
  // The Interviews page for one job (🎤 on its row) replaces the job list
  // until Back; a company page can open on top of it.
  const [interviewJobId, setInterviewJobId] = useState<any>(null);
  // /?editJob=<id> opens the app straight on that job's edit form (the ✎ on
  // the Interviews page opens it in a new tab so the interview isn't
  // disturbed). The job is fetched directly so the tab shows it whichever
  // person is selected; saving or cancelling closes a tab we were opened
  // into, else drops back to the job list.
  const [editJobPage, setEditJobPage] = useState<any>(null);
  // Whether an AI provider is ready (shows the AI-backed
  // actions in the job form).
  const [aiReady, setAiReady] = useState(false);
  const companySearch = useCompanySearch(personId, aiReady);
  const [aiKnown, setAiKnown] = useState(false);
  // The setup wizard, over everything else: undefined until main says whether the first run is
  // still pending, null when it isn't open. newPerson asks only what belongs to a person; adding
  // starts without one.
  const [wizard, setWizard] = useState<{ firstRun?: boolean; newPerson?: boolean; adding?: boolean; step: number } | null | undefined>(isChildWindow ? null : undefined);
  const whatsNew = useWhatsNew(!isChildWindow);
  const [savedFilters] = useState(loadSavedFilters);
  const [showNotInterested, setShowNotInterested] = useState(savedFilters.showNotInterested);
  const [emailsToVerify, setEmailsToVerify] = useState(savedFilters.emailsToVerify);
  const [statusFilters, setStatusFilters] = useState(savedFilters.statusFilters); // empty = all statuses
  const [levelFilter, setLevelFilter] = useState(savedFilters.levelFilter);
  const [textFilter, setTextFilter] = useState(savedFilters.textFilter);
  const [dateFilter, setDateFilter] = useState(savedFilters.dateFilter); // any | today | 7d | 30d | day
  const [customDate, setCustomDate] = useState(savedFilters.customDate ?? todayStr());
  const [sort, setSort] = useState(savedFilters.sort);
  const [error, setError] = useState<any>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [editingJob, setEditingJob] = useState<any>(null);
  const [generatingIds, setGeneratingIds] = useState(new Set<any>()); // jobs with a generation in flight
  const [summarizingIds, setSummarizingIds] = useState(new Set<any>()); // jobs whose posting is being read
  const [generateFor, setGenerateFor] = useState<any>(null); // job whose special-instructions form is open in the table
  // Applying to several jobs: the ticked jobs, "Generate docs" progress, and the queue Claude works through.
  const [checkedIds, setCheckedIds] = useState(new Set<any>());
  const [bulkGeneration, setBulkGeneration] = useState<any>(null);
  const docsQueue = useRef<any[]>([]); // jobs whose documents come next, after the one being written
  const docsRunning = useRef(false);
  const latest = useRef<any>({});
  latest.current = { jobs, generatingIds, personId };
  // Jobs to apply to once their documents are written: job id → its pick, { personId, started }, one
  // per click on Start applying, where started lists the pick's jobs already handed to Claude.
  const applyWaiting = useRef(new Map<number, any>());
  const [applyWaitingCount, setApplyWaitingCount] = useState(0);
  const assistantHeld = useRef(new Set<any>()); // people who stopped Claude: only they start it again
  const [applyQueue, setApplyQueue] = useState<any>({ queue: [], command: '' });
  // The assistant that works through the queue (main/assistant.ts), and whether its panel is open.
  const [assistant, setAssistant] = useState<any>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const assistantRunning = Boolean(assistant && assistant.status !== 'stopped');
  // Stop was pressed: Claude still runs, but takes up no jobs until told to.
  const assistantStopped = assistant?.status === 'idle' && assistantHeld.current.has(personId);
  useEffect(() => {
    setAssistant(null);
    if (!desktop || personId == null) return;
    let stale = false;
    const off = desktop.on('assistant.state', (m: any) => { if (m.personId === personId) { stale = true; setAssistant(m.state); } });
    desktop.call('assistant', { op: 'state', personId }).then(s => { if (!stale) setAssistant(s); }).catch(() => {});
    return off;
  }, [personId]);
  // Jobs whose status was just changed here and whose follow-up prompt is
  // still open: "Not Interested" until the reasons are saved or skipped; "Applied" until the
  // application-details prompt is dismissed. They stay visible even when the
  // status filter would hide them.
  const [pinnedIds, setPinnedIds] = useState(new Set<any>());
  // The "Are you done with this application?" prompt: { jobs, proceed } (see confirmLeaveApplied).
  const [leaveCheck, setLeaveCheck] = useState<any>(null);
  // Jobs whose status drop-down has focus. Arrow keys and type-ahead on a
  // closed <select> save every status they pass through, so the row is held
  // on screen until the drop-down loses focus — otherwise an in-between
  // status the filter hides would pull the row away mid-choice.
  const [heldIds, setHeldIds] = useState(new Set<any>());
  // A job as it was before its drop-down got focus, and before it was marked Not Interested there:
  // what Cancel and Undo go back to.
  const beforeHold = useRef(new Map());
  const beforePass = useRef(new Map());
  // The last decision, for its Undo message: { job (as it was), hidden and favorite (its company), text }.
  const [decided, setDecided] = useState<any>(null);
  useEffect(() => {
    if (!decided) return undefined;
    const timer = setTimeout(() => setDecided(null), 10_000);
    return () => clearTimeout(timer);
  }, [decided]);
  useEffect(() => setDecided(null), [personId]);
  // Per-job chain of in-flight updates, so rapid status changes reach the
  // server (and come back) in the order they were made.
  const updateQueues = useRef(new Map());
  // Every skill ever recorded as missing, for the "Not Qualified" suggestions.
  const [knownSkills, setKnownSkills] = useState<any[]>([]);

  const refreshError = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const peopleData = await fetchPeople();
      setPeople(peopleData);
      // Keep the selection valid: fall back to the first person when the saved
      // selection is gone (or this is the first load).
      let pid = personId;
      if (!peopleData.some(p => p.id === pid)) {
        pid = peopleData[0]?.id ?? null;
        setPersonId(pid);
      }
      const [jobsData, statsData, companiesData, skillsData, contactsData, queueData] = await Promise.all([fetchJobs(pid), fetchStats(pid), fetchCompanies(pid), fetchMissingSkills(), fetchContacts(),
        pid ? fetchApplicationQueue(pid) : { queue: [], command: '' }]);
      setApplyQueue(queueData);
      setJobs(jobsData);
      setStats(statsData);
      setCompanies(companiesData);
      setKnownSkills(skillsData);
      setContacts(contactsData);
      // Only its own message: a refresh follows every write, also the failed one an error is about.
      const own = refreshError.current;
      refreshError.current = null;
      if (own) setError(prev => (prev === own ? null : prev));
    } catch (err) {
      refreshError.current = err.message;
      setError(err.message);
    }
  }, [personId]);

  useEffect(() => {
    refresh();
    // Main tells every page when the database changes: an edit here, or another process
    // (the MCP server, a scheduled search). A slow poll is the fallback.
    let timer: any = null;
    const off = onDbChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 250);
    });
    const interval = setInterval(refresh, 120_000);
    return () => { off(); clearTimeout(timer); clearInterval(interval); };
  }, [refresh]);

  useEffect(() => {
    if (isChildWindow) return;
    fetchSetup().then(s => setWizard(s.status === 'pending' ? { firstRun: true, step: s.step } : null)).catch(() => setWizard(null));
  }, []);

  // Closing or reloading the window with unsaved settings: main holds it back, and Settings asks (main/index.ts).
  useEffect(() => desktop?.on('window.unsaved', () => {
    setLeavingSettings({ proceed: () => { void desktop!.window('leave'); } });
  }), []);

  // A notification's click opens what it is about: Searches, or Emails for the person they are for.
  useEffect(() => desktop?.on('app.navigate', (d: any) => {
    if (isChildWindow || !['searches', 'emails'].includes(d?.view)) return;
    if (d.personId) setPersonId(d.personId);
    showView(d.view);
  }), []);

  // Settings → AI changes go through the API, which also signals db.changed.
  useEffect(() => {
    const load = () => fetchAiStatus().then(s => { setAiReady(Boolean(s.api_credentials_found)); setAiKnown(true); }).catch(() => {});
    load();
    let timer: any = null;
    const off = onDbChanged(() => { clearTimeout(timer); timer = setTimeout(load, 500); });
    const offSignIn = desktop?.on('claude.signIn', load);
    return () => { off(); offSignIn?.(); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get('editJob'));
    if (!Number.isInteger(id) || id <= 0) return;
    fetchJob(id).then(job => {
      setPersonId(job.person_id);
      setEditJobPage(job);
    }).catch(err => setError(`Couldn't open job ${id} for editing: ${err.message}`));
  }, []);

  const closeEditJobPage = () => {
    if (window.opener) {
      window.close();
      return; // (falls through only if the browser refused to close the tab)
    }
    window.history.replaceState(null, '', window.location.pathname);
    setEditJobPage(null);
  };

  useEffect(() => {
    try {
      if (personId != null) localStorage.setItem(PERSON_STORAGE_KEY, String(personId));
    } catch { /* storage blocked — the selection just won't persist */ }
  }, [personId]);

  // Persist the view (filters + sort) so it survives refreshes and restarts.
  useEffect(() => {
    try {
      localStorage.setItem(
        FILTERS_STORAGE_KEY,
        JSON.stringify({ statusFilters, levelFilter, textFilter, dateFilter, customDate, showNotInterested, emailsToVerify, sort })
      );
    } catch { /* storage full or blocked — the view just won't persist */ }
  }, [statusFilters, levelFilter, textFilter, dateFilter, customDate, showNotInterested, emailsToVerify, sort]);

  // Suggestions for the missing-skills prompt: the server's list plus anything
  // entered since the last refresh (inline edits only update the local job).
  const skillOptions = useMemo(() => {
    const local = jobs.flatMap(j => parseSkills(j.missing_skills));
    const uses = new Map<string, number>();
    for (const s of local) uses.set(s.toLowerCase(), (uses.get(s.toLowerCase()) ?? 0) + 1);
    const count = (s) => uses.get(s.toLowerCase()) ?? 0;
    return parseSkills([...knownSkills, ...local].join(','))
      .sort((a, b) => count(b) - count(a) || a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [knownSkills, jobs]);

  // Free-text "Other" reasons already used, most used first, for the
  // reason box's suggestions.
  const customReasons = useMemo(() => {
    const counts = new Map();
    for (const j of jobs) {
      for (const r of parseReasons(j.rejection_reason)) if (!REJECTION_REASONS.includes(r)) counts.set(r, (counts.get(r) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r);
  }, [jobs]);

  const flashSaved = () => {
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1200);
  };

  const handleAdd = async (job) => {
    const result = await addJob({ ...job, person_id: personId });
    if (result.added === 0) {
      throw new Error('That posting URL is already tracked.');
    }
    await refresh();
    for (const added of result.jobs ?? []) autoDocs(null, added);
    flashSaved();
  };

  const switchPerson = (id: number) => {
    setSelectedId(null);
    setDetailOpen(false);
    setCheckedIds(new Set());
    setEditingJob(null);
    setGenerateFor(null);
    setPersonId(id); // triggers a refresh scoped to them
  };

  const handleRemovePerson = async () => {
    const gone = personId;
    await removePerson(gone);
    stopWaiting([...applyWaiting.current].filter(([, pick]) => pick.personId === gone).map(([id]) => id));
    assistantHeld.current.delete(gone);
    setSelectedId(null);
    setCheckedIds(new Set());
    setPeople(all => all.filter(p => p.id !== gone));
    setPersonId(people.find(p => p.id !== gone)?.id ?? null); // triggers a refresh scoped to them
    showView('jobs');
    flashSaved();
  };

  // The select is controlled by personId, so a cancelled leave keeps it on the current person.
  const handleSelectPerson = (value) => confirmLeaveSettings(() => confirmLeaveApplied(() => {
    if (value === '__add__') setWizard({ newPerson: true, adding: true, step: 0 });
    else switchPerson(Number(value));
  }));

  // onSaved runs together with the list's own change, so the two show at once.
  const handleUpdate = async (id, fields, onSaved?: () => void) => {
    const before = latest.current.jobs.find(j => j.id === id);
    // Pin (or unpin) right away rather than after the save, so a row whose
    // drop-down loses focus mid-save isn't dropped before its prompt shows.
    if (fields.status === 'Applied' || (fields.status === 'Not Interested' && !('rejection_reason' in fields))) {
      if (fields.status === 'Not Interested' && before?.status !== 'Not Interested') beforePass.current.set(id, beforeHold.current.get(id) ?? before);
      setPinnedIds(prev => new Set(prev).add(id));
    } else if (fields.status && !onSaved) {
      unpinJob(id);
    }
    try {
      const queued = (updateQueues.current.get(id) || Promise.resolve())
        .catch(() => {})
        .then(() => updateJob(id, fields));
      updateQueues.current.set(id, queued);
      const updated = await queued;
      if (updateQueues.current.get(id) === queued) updateQueues.current.delete(id);
      // Merged: an update's answer lacks the list's own columns (emails, interviews).
      setJobs(prev => prev.map(j => (j.id === id ? { ...j, ...updated } : j)));
      onSaved?.();
      if (fields.status) autoDocs(before, updated);
      setStats(await fetchStats(personId));
      // A new Referred-by name lands on the company's referrals list server-side.
      if ('referred_by' in fields) setCompanies(await fetchCompanies(personId));
      // A job flagged as handled by a recruiter leaves the application queue.
      if ('via_recruiter' in fields) setApplyQueue(await fetchApplicationQueue(personId));
      flashSaved();
      return updated;
    } catch (err) {
      if (fields.status && !onSaved) unpinJob(id);
      setError(err.message);
      return null;
    }
  };

  const unpinJob = (id) => {
    setPinnedIds(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // A decision on a job: the thumbs, or the answer to why not. When the list no longer shows the
  // job, the next one opens. Undo puts back what was there before, reasons included.
  const handleDecide = async (job, fields, { hideCompany = false } = {}) => {
    const before = beforePass.current.get(job.id) ?? job;
    const leaves = (hideCompany && !showNotInterested)
      || (statusFilters.length ? !statusFilters.includes(fields.status) : HIDDEN_STATUSES.includes(fields.status));
    const at = visibleJobs.findIndex(j => j.id === job.id);
    const open = (j) => j.id !== job.id && !(hideCompany && j.company === job.company);
    const next = visibleJobs.slice(at + 1).find(open) ?? visibleJobs.slice(0, Math.max(at, 0)).reverse().find(open);
    const updated = await handleUpdate(job.id, fields, () => {
      unpinJob(job.id);
      releaseJob(job.id);
      beforePass.current.delete(job.id);
      if (leaves) setSelectedId(next?.id ?? null);
      const said = before.status === fields.status ? `Reasons saved for ${job.company}` : `${job.company} marked ${fields.status}`;
      setDecided({ job: before, hidden: hideCompany, favorite: favoriteCompanies.has(job.company), text: said + (aiReady && wantsDocs(before, { ...job, ...fields }) ? '. Documents are being written.' : '') });
    });
    if (updated && hideCompany && !await handleCompanySave(job.company, { not_interested: true })) {
      setDecided(prev => (prev?.job === before ? { ...prev, hidden: false } : prev));
    }
    return updated;
  };
  const undoDecision = async () => {
    const { job, hidden, favorite } = decided;
    setDecided(null);
    docsQueue.current = docsQueue.current.filter(q => !(q.auto && q.job.id === job.id));
    if (hidden) await handleCompanySave(job.company, { not_interested: false, ...(favorite ? { favorite } : {}) });
    await handleUpdate(job.id, beforeFields(job), () => { unpinJob(job.id); setSelectedId(job.id); });
  };
  const beforeFields = (job) => ({ status: job.status, rejection_reason: job.rejection_reason, missing_skills: job.missing_skills });
  // Cancel, when the drop-down had already saved Not Interested: back to the status before it.
  const cancelPass = async (job) => {
    const before = beforePass.current.get(job.id);
    beforePass.current.delete(job.id);
    if (before) await handleUpdate(job.id, beforeFields(before), () => unpinJob(job.id));
    else unpinJob(job.id);
  };

  const holdJob = (id) => {
    const job = latest.current.jobs.find(j => j.id === id);
    if (job && !beforeHold.current.has(id)) beforeHold.current.set(id, job);
    setHeldIds(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  const releaseJob = (id) => {
    beforeHold.current.delete(id);
    setHeldIds(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // Save from the edit form; receives only the changed fields (may be none).
  // Errors propagate so the form can display them next to the inputs.
  const handleEditSave = async (fields) => {
    if (!Object.keys(fields).length) return;
    const updated = await updateJob(editingJob.id, fields);
    setJobs(prev => prev.map(j => (j.id === editingJob.id ? { ...j, ...updated } : j)));
    autoDocs(editingJob, updated);
    setStats(await fetchStats(personId));
    if ('referred_by' in fields || 'company' in fields) setCompanies(await fetchCompanies(personId));
    flashSaved();
  };

  const handleDelete = async (id) => {
    try {
      await deleteJob(id);
      setJobs(prev => prev.filter(j => j.id !== id));
      setStats(await fetchStats(personId));
      flashSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  // Tailored resume + cover letter for one job via the server's Anthropic API
  // call, steered by the candidate's special instructions for it (if any).
  const handleGenerate = async (job, instructions = '') => {
    setGeneratingIds(prev => new Set(prev).add(job.id));
    try {
      const result = await generateDocuments(job.id, instructions);
      if (result.documents?.length) {
        // Only missing documents are generated, so merge with what the job
        // already had rather than replacing it.
        setJobs(prev => prev.map(j => {
          if (j.id !== job.id) return j;
          const kinds = new Set((j.doc_kinds || '').split(',').filter(Boolean));
          for (const d of result.documents) kinds.add(d.kind);
          return { ...j, doc_kinds: [...kinds].join(',') };
        }));
        flashSaved();
      }
      return result;
    } finally {
      setGeneratingIds(prev => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  };

  // Claude reads the posting and fills in the job's summary, expectations, workplace and travel.
  const handleSummarize = async (job) => {
    setError(null);
    setSummarizingIds(prev => new Set(prev).add(job.id));
    try {
      const updated = await summarizeJob(job.id);
      setJobs(prev => prev.map(j => (j.id === job.id ? { ...j, ...updated } : j)));
      flashSaved();
    } catch (err) {
      setError(`${job.title} (${job.company}): ${err.message}`);
    } finally {
      setSummarizingIds(prev => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  };

  // Attach a hand-made resume/cover letter to a job — a first upload via the
  // row's 📎 menu, or a replacement of a generated one via "Upload
  // replacement…" in that document's menu.
  const handleUploadDocument = async (job, kind, file) => {
    setError(null);
    try {
      await uploadJobDocument(job.id, kind, file);
      setJobs(prev => prev.map(j => {
        if (j.id !== job.id) return j;
        const kinds = new Set((j.doc_kinds || '').split(',').filter(Boolean));
        kinds.add(kind);
        return { ...j, doc_kinds: [...kinds].join(',') };
      }));
      flashSaved();
      applyIfReady(job.id);
    } catch (err) {
      setError(`${job.title} (${job.company}): ${err.message}`);
    }
  };

  // Delete one of a job's documents ("Delete" in its menu, already confirmed
  // there) — the required step before ✨ can generate a fresh one.
  const handleDeleteDocuments = async (job, kind) => {
    setError(null);
    try {
      await deleteJobDocuments(job.id, kind);
      setJobs(prev => prev.map(j => (j.id === job.id
        ? { ...j, doc_kinds: (j.doc_kinds || '').split(',').filter(k => k && k !== kind).join(',') }
        : j)));
      flashSaved();
    } catch (err) {
      setError(`${job.title} (${job.company}): ${err.message}`);
    }
  };

  // Generate one job's missing documents with the candidate's special
  // instructions. The table view's ✨ asks for them in GenerateForm;
  // the job detail's Documents tab asks inline and calls this directly.
  const handleGenerateOne = async (job, instructions = '') => {
    setError(null);
    let error = '';
    try {
      await handleGenerate(job, instructions);
    } catch (err) {
      error = err.message;
    }
    // One that is also in line for its documents gets another try there.
    if (!await applyIfReady(job.id) && !docsQueue.current.some(q => q.job.id === job.id)) error = notApplied(job.id, error);
    if (error) setError(`${job.title} (${job.company}): ${error}`);
  };

  // ---- Applying to several jobs ----
  const toggleChecked = (id) => setCheckedIds(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const handleBulkInterested = async (targets) => {
    for (const job of targets) if (!await handleUpdate(job.id, { status: 'Interested' })) return;
  };

  // Writes documents one job at a time: each takes minutes and several model calls. Jobs added
  // meanwhile join the line. A failure is listed and the rest carry on; Stop empties the line and
  // lets the current job finish. auto: started by marking a job Interested.
  const queueDocs = async (targets, auto = false) => {
    const added = targets.filter(job => !latest.current.generatingIds.has(job.id) && !docsQueue.current.some(q => q.job.id === job.id));
    if (!added.length) return;
    docsQueue.current.push(...added.map(job => ({ job, auto })));
    const waiting = () => docsQueue.current.map(q => q.job.id);
    if (docsRunning.current) {
      setBulkGeneration(prev => ({ ...prev, stopping: false, total: prev.done + 1 + docsQueue.current.length, waiting: waiting() }));
      return;
    }
    docsRunning.current = true;
    const failures: any[] = [];
    let done = 0;
    let quiet = true; // only automatic ones: nothing to dismiss when all went well
    while (docsQueue.current.length) {
      const next = docsQueue.current.shift();
      // It may have changed while it waited: set to another status, or its documents made by hand.
      const shown = latest.current.jobs.find(j => j.id === next.job.id);
      const now = shown?.updated_at >= next.job.updated_at ? shown : next.job;
      if (latest.current.generatingIds.has(next.job.id)) continue;
      if (!stillWantsDocs(now)) {
        if (!await applyIfReady(next.job.id)) stopWaiting([next.job.id]);
        continue;
      }
      quiet = quiet && next.auto;
      const label = `${next.job.title} at ${next.job.company}`;
      setBulkGeneration({ running: true, stopping: false, done, total: done + 1 + docsQueue.current.length, current: label, failures: [...failures], waiting: waiting() });
      let error = '';
      try {
        await handleGenerate(next.job);
      } catch (err) {
        error = err.message;
      }
      if (!await applyIfReady(next.job.id)) error = notApplied(next.job.id, error);
      if (error) failures.push({ id: next.job.id, label, error });
      done++;
    }
    docsRunning.current = false;
    setBulkGeneration(done && (failures.length || !quiet) ? { running: false, done, total: done, failures } : null);
  };

  const stopDocs = () => {
    docsQueue.current = [];
    stopWaiting([...applyWaiting.current.keys()]);
    setBulkGeneration(prev => ({ ...prev, stopping: true, total: prev.done + 1, waiting: [] }));
  };

  // A job marked Interested gets its resume and cover letter written without asking, if Claude (or
  // another provider) is set up.
  const autoDocs = (before, job) => {
    if (!aiReady || !wantsDocs(before, job)) return;
    // A window that closes after saving can't show progress; the app's own process does the work.
    if (window.opener) generateDocuments(job.id).catch(() => {});
    else queueDocs([job], true);
  };

  // What the panel and the queue ask of the assistant; each call answers with its new state.
  const askAssistant = async (forPerson, op: string, args: any = {}) => {
    if (!desktop) throw new Error('The assistant only runs in the JobTracker app');
    const state = await desktop.call('assistant', { op, personId: forPerson, ...args });
    if (latest.current.personId === forPerson) setAssistant(state);
  };
  const assistantCall = async (op: string, args: any = {}) => {
    setError(null);
    const working = ['starting', 'working'].includes(assistant?.status);
    if (op === 'stop') assistantHeld.current.add(personId);
    else if (['start', 'reply', 'answer', 'submit'].includes(op)) assistantHeld.current.delete(personId);
    try {
      await askAssistant(personId, op, args);
      // Cleared while it worked: jobs still waiting for their documents don't start it again.
      if (op === 'clear' && working) assistantHeld.current.add(personId);
    } catch (err) {
      setError(callError(err));
    }
  };
  const startAssistant = (text = '') => { setAssistantOpen(true); return assistantCall('start', { text }); };

  const reviewAnswers = () => { setAssistantOpen(true); return assistantCall('review'); };
  const canReviewAnswers = !['starting', 'working'].includes(assistant?.status);

  // Puts jobs that have their documents in the queue and has Claude start on them. It can run long
  // after the click, so another person's jobs may be on screen by then.
  const beginApplying = async (pick, ids: number[]) => {
    const onScreen = () => latest.current.personId === pick.personId;
    const earlier = [...pick.started];
    pick.started.push(...ids);
    try {
      const { rejected, ...queue } = await startApplications(pick.personId, ids, earlier);
      if (onScreen()) setApplyQueue(queue);
      if (rejected.length) setError(`Not queued: ${rejected.map(r => `#${r.job_id} (${r.reason})`).join(', ')}`);
      const jobIds = ids.filter(id => !rejected.some(r => r.job_id === id));
      if (!jobIds.length || assistantHeld.current.has(pick.personId)) return;
      if (!earlier.length && onScreen()) setAssistantOpen(true);
      await askAssistant(pick.personId, 'start', { jobIds, later: earlier.length > 0 });
    } catch (err) {
      setError(callError(err));
    }
  };

  const stopWaiting = (ids: number[]) => {
    for (const id of ids) applyWaiting.current.delete(id);
    setApplyWaitingCount(applyWaiting.current.size);
  };

  // Starts on a job that waited for its documents, if it has them now. False: it still lacks some.
  // It asks the database, since the job may not be the shown person's.
  const applyIfReady = async (id: number) => {
    const pick = applyWaiting.current.get(id);
    if (!pick) return true;
    const job = await fetchJob(id).catch(() => null);
    if (applyWaiting.current.get(id) !== pick) return true; // started or cancelled meanwhile
    if (job && canSelect(job) && stillWantsDocs(job)) return false;
    stopWaiting([id]);
    // Not when it was closed, applied to or given to a recruiter while it waited.
    if (job && canSelect(job) && bulkTargets([job]).apply.length) beginApplying(pick, [id]);
    else if (job && limitWarning(job)) setError(`Not applied to ${job.title}. ${limitWarning(job)}.`);
    return true;
  };

  // Gives up on a job whose documents couldn't be written, and says so.
  const notApplied = (id: number, error: string) => {
    stopWaiting([id]);
    return `Not applied to, because its documents weren't all written${error && `: ${error}`}`;
  };

  // Marks the new jobs Interested and writes the missing documents. Claude starts at once on jobs
  // that have theirs, and on each of the others as soon as its own are ready.
  const handleStartApplying = async (picked) => {
    setError(null);
    setCheckedIds(new Set());
    // Asked of the database: an application elsewhere may have used up a company's limit just now.
    const now = await Promise.all(picked.map(job => fetchJob(job.id).catch(() => job)));
    const targets = now.filter(job => !limitWarning(job));
    const full = [...new Set(now.map(limitWarning).filter(Boolean))];
    if (full.length) {
      setError(`Not applied to ${now.length - targets.length} of ${now.length}. ${full.join('. ')}.`);
      refresh();
    }
    if (!targets.length) return;
    assistantHeld.current.delete(personId);
    const pick = { personId, started: [] };
    // Before the status changes, which start writing documents.
    for (const job of targets) if (!docsReady(job)) applyWaiting.current.set(job.id, pick);
    setApplyWaitingCount(applyWaiting.current.size);
    const unsaved = new Set();
    for (const job of targets) {
      if (job.status === 'new' && !await handleUpdate(job.id, { status: 'Interested' })) unsaved.add(job.id);
    }
    stopWaiting([...unsaved] as number[]);
    queueDocs(targets.filter(job => job.status !== 'new' && !docsReady(job)), true);
    const ready = targets.filter(job => docsReady(job) && !unsaved.has(job.id)).map(job => job.id);
    if (ready.length) await beginApplying(pick, ready);
  };

  const handleClearQueue = async () => {
    try {
      // Clearing away finished jobs only leaves the ones still waiting for documents alone.
      if (unfinished(applyQueue.queue).length) stopWaiting([...applyWaiting.current].filter(([, pick]) => pick.personId === personId).map(([id]) => id));
      await clearApplicationQueue(personId);
      setApplyQueue(prev => ({ ...prev, queue: [] }));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCompanySave = async (name, fields) => {
    try {
      const updated = await updateCompany(name, fields, personId);
      setCompanies(prev =>
        prev.some(c => c.name === name)
          ? prev.map(c => (c.name === name ? { ...c, ...updated } : c))
          : [...prev, updated]
      );
      flashSaved();
      return updated;
    } catch (err) {
      setError(err.message);
    }
  };

  // A company added from the companies page opens straight away, so its
  // profile can be filled in or researched. Errors surface in the form.
  const handleAddCompany = async (fields) => {
    const company = await addCompany(fields, personId);
    setCompanies(prev => [...prev.filter(c => c.name !== company.name), company].sort((a, b) => a.name.localeCompare(b.name)));
    setActiveCompany(company.name);
    flashSaved();
  };

  // Contacts: shared like companies; errors surface in the form that made
  // the change (they propagate), except deletes, which report in the banner.
  const refreshContacts = async () => {
    try {
      setContacts(await fetchContacts());
    } catch (err) {
      setError(err.message);
    }
  };
  const handleAddContact = async (fields) => {
    const contact = await addContact(fields);
    setContacts(prev => [...prev, contact].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
    flashSaved();
  };
  const handleSaveContact = async (id, fields) => {
    const contact = await updateContact(id, fields);
    setContacts(prev => prev.map(c => (c.id === id ? contact : c)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
    flashSaved();
  };
  const handleDeleteContact = async (id) => {
    try {
      await deleteContact(id);
      setContacts(prev => prev.filter(c => c.id !== id));
      flashSaved();
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1131px)');
    const change = () => { setMenuOpen(false); setWide(query.matches); };
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  useLayoutEffect(() => {
    setSlots({ start: document.getElementById(TITLEBAR_SLOT_START), end: document.getElementById(TITLEBAR_SLOT_END) });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(RAIL_MODE_KEY, railMode);
      localStorage.setItem(RAIL_HIDDEN_KEY, railHidden ? '1' : '0');
    } catch { /* storage blocked — the rail state just won't persist */ }
  }, [railMode, railHidden]);

  const showView = (next) => {
    setActiveCompany(null);
    setAddingJob(false);
    setEditingJob(null);
    setGenerateFor(null);
    setLeaveCheck(null);
    setInterviewJobId(null);
    if (editJobPage) {
      window.history.replaceState(null, '', window.location.pathname);
      setEditJobPage(null);
    }
    setView(next);
    setMenuOpen(false);
    setDetailOpen(false);
  };

  // Every user-triggered way off the Settings page checks this exactly once,
  // first, so unsaved settings are never dropped silently (showView itself
  // stays unguarded). The Settings page asks, at its top.
  const confirmLeaveSettings = (proceed: () => void) => {
    if (view !== 'settings' || !settingsDirty) proceed();
    else setLeavingSettings({ proceed });
  };

  // Rail navigation, the ⚙ and the Settings page's back button. Entering
  // Settings isn't leaving it, so it doesn't ask; the ⚙ does nothing while
  // Settings is open (Back leaves it). section picks the Settings page to open.
  const navigate = (next, section?) => {
    if (next === 'settings' && view === 'settings' && !section) return;
    const go = () => confirmLeaveApplied(() => {
      if (next === 'settings') setSettingsSection(resolveSettingsSection(section, personId != null));
      showView(next);
    });
    if (next === 'settings') go();
    else confirmLeaveSettings(go);
  };

  // Jobs just marked Applied whose application questions are still open (Done not
  // pressed). Every way off the job (another job, Back, the rail, a company or
  // interviews page, another person) asks first, in-app: "Done" closes the
  // questions and goes on; "Not yet" stays. keepId is a job that stays on screen.
  const confirmLeaveApplied = (proceed, keepId?) => {
    const open = jobs.filter(j => pinnedIds.has(j.id) && j.status === 'Applied' && j.id !== keepId);
    if (open.length) setLeaveCheck({ jobs: open, proceed });
    else proceed();
  };
  // Done was pressed on the job itself, or its status changed: nothing left to ask.
  useEffect(() => {
    setLeaveCheck(check => (check && !check.jobs.some(j => pinnedIds.has(j.id)) ? null : check));
  }, [pinnedIds]);
  const finishLeaveCheck = (done) => {
    const check = leaveCheck;
    setLeaveCheck(null);
    if (!done || !check) return;
    check.jobs.forEach(j => unpinJob(j.id));
    check.proceed();
  };

  // Leaving the Interviews page: the job list's interview counts may have changed.
  const closeInterviews = () => {
    setInterviewJobId(null);
    refresh();
  };

  // Ticked jobs that still exist, whether or not the filters show them.
  const checkedJobs = jobs.filter(j => checkedIds.has(j.id) && canSelect(j));
  // The job list is showing (no company, add-job or interviews page on top, companies view not selected).
  const jobsView = view === 'jobs' && !activeCompany && !addingJob && interviewJobId == null && !editJobPage;
  // Named in the company pages, since favorite / not-interested are theirs.
  const personName = people.find(p => p.id === personId)?.name;

  const toggleStatus = (s) => {
    setStatusFilters(prev => prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]);
  };

  const handleSort = (key) => {
    setSort(prev =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'date_found' ? 'desc' : 'asc' }
    );
  };

  // Companies the selected person flagged "not interested" — their jobs are
  // hidden unless asked for. (Both company flags are per person; the server
  // returns the selected person's.)
  const flaggedCompanies = useMemo(
    () => new Set(companies.filter(c => c.not_interested).map(c => c.name)),
    [companies]
  );

  // Favorite companies — their jobs win ties within the chosen sort order.
  const favoriteCompanies = useMemo(
    () => new Set(companies.filter(c => c.favorite).map(c => c.name)),
    [companies]
  );

  // Company name -> everyone who has referred the candidate to its jobs, for
  // the Referred-by drop-downs.
  const companyReferrals = useMemo(
    () => new Map(companies.filter(c => c.referrals).map(c => [c.name, parseNames(c.referrals)])),
    [companies]
  );

  const logos = useMemo(() => new Map(companies.map(c => [c.name, c.logo_url])), [companies]);

  const visibleJobs = useMemo(() => {
    const text = textFilter.trim().toLowerCase();
    const dateMin =
      dateFilter === 'today' ? todayStr()
      : dateFilter === '7d' ? daysAgoStr(7)
      : dateFilter === '30d' ? daysAgoStr(30)
      : null;

    const filtered = jobs.filter(job => {
      if (!showNotInterested && flaggedCompanies.has(job.company)) return false;
      const kept = pinnedIds.has(job.id) || heldIds.has(job.id);
      if (statusFilters.length && !statusFilters.includes(job.status) && !kept) return false;
      // Duplicates are ignored unless asked for by name.
      if (!statusFilters.length && HIDDEN_STATUSES.includes(job.status) && !kept) return false;
      if (emailsToVerify && !job.emails_to_verify) return false;
      if (levelFilter && job.level !== levelFilter) return false;
      if (dateFilter === 'day' && job.date_found !== customDate) return false;
      if (dateMin && job.date_found < dateMin) return false;
      if (!text) return true;
      // "#42" matches only job 42; a bare "42" matches job 42 as well as any
      // text containing 42.
      const idMatch = text.match(/^#\s*(\d+)$/);
      if (idMatch) return job.id === Number(idMatch[1]);
      if (/^\d+$/.test(text) && job.id === Number(text)) return true;
      return [job.title, job.company, job.category, job.fit, job.summary, job.expectations, job.work_mode, job.travel, job.note, job.user_note, job.salary, job.rejection_reason, job.missing_skills, job.application_notes, job.referred_by]
        .some(v => (v || '').toLowerCase().includes(text));
    });

    const cmp = COMPARATORS[sort.key] || COMPARATORS.date_found;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      // The chosen column sort is primary; favorite companies win ties within it.
      const favDiff = Number(favoriteCompanies.has(b.company)) - Number(favoriteCompanies.has(a.company));
      const result = cmp(a, b) * sign || favDiff;
      // Stable, sensible tie-break: newest first, then company.
      return result || b.date_found.localeCompare(a.date_found) || a.company.localeCompare(b.company);
    });
  }, [jobs, statusFilters, levelFilter, textFilter, dateFilter, customDate, sort, showNotInterested, emailsToVerify, flaggedCompanies, favoriteCompanies, pinnedIds, heldIds]);

  // Stage counts match the jobs that are actually reachable in the list, so
  // they exclude not-interested companies unless those are being shown.
  const tileCounts = useMemo(() => {
    const counted = showNotInterested ? jobs : jobs.filter(j => !flaggedCompanies.has(j.company));
    const byStatus = Object.fromEntries(STATUSES.map(s => [s, 0]));
    for (const job of counted) byStatus[job.status] = (byStatus[job.status] ?? 0) + 1;
    return byStatus;
  }, [jobs, flaggedCompanies, showNotInterested]);

  // Ladder-ordered levels present in the data, plus any custom values.
  const levelOptions = useMemo(() => {
    const present = new Set(jobs.map(j => j.level).filter(Boolean));
    return [...LEVELS.filter(l => present.has(l)), ...[...present].filter(l => !LEVELS.includes(l)).sort()];
  }, [jobs]);

  // Count of filters living in the flyout; the search box sits inline in the
  // bar and shows its own state, so it's excluded from the badge and chips.
  const flyoutFilterCount =
    statusFilters.length
    + (levelFilter ? 1 : 0)
    + (dateFilter !== 'any' ? 1 : 0)
    + (showNotInterested ? 1 : 0)
    + (emailsToVerify ? 1 : 0);
  const filtersActive = flyoutFilterCount > 0 || Boolean(textFilter.trim());

  const clearFilters = () => {
    setStatusFilters([]);
    setLevelFilter('');
    setTextFilter('');
    setDateFilter('any');
    setShowNotInterested(false);
    setEmailsToVerify(false);
  };

  // Emails waiting to be verified: the notice on the Jobs page, and the count in the rail.
  const toVerify = stats?.emailsToVerify ?? 0;
  // Hidden until there are more than when Hide was pressed.
  const [noticeHidden, setNoticeHidden] = useState({ personId, count: 0 });
  useEffect(() => {
    setNoticeHidden(h => (h.personId === personId && toVerify < h.count ? { ...h, count: toVerify } : h));
  }, [personId, toVerify]);
  const showEmailsNotice = toVerify > (noticeHidden.personId === personId ? noticeHidden.count : 0);
  // The jobs the filter would show, once the other filters are cleared.
  const toVerifyJobs = jobs.filter(j => j.emails_to_verify > 0 && !flaggedCompanies.has(j.company) && !HIDDEN_STATUSES.includes(j.status));
  // The rest have no job yet, or a hidden one: only the Emails page has them.
  const toVerifyUnlisted = toVerify - toVerifyJobs.reduce((sum, j) => sum + j.emails_to_verify, 0);


  const allCount = STATUSES.reduce((count, stage) => count + (HIDDEN_STATUSES.includes(stage) ? 0 : tileCounts[stage]), 0);
  // Icons only (wide windows): each label shows as the button's tooltip, with
  // its count; the accessible name keeps both.
  // Beside the assistant's panel the rail always shrinks, unless the window has room for everything.
  const squeezed = wide && !roomy && assistantOpen;
  const iconsOnly = wide && (railMode === 'icons' || squeezed);
  const railTip = (label, count?) => (iconsOnly ? (count == null ? label : `${label} (${count})`) : undefined);

  const railCount = (label) => (label === 'Emails' && toVerify ? toVerify : null);

  const stageButton = stage => {
    const label = stage === 'new' ? 'New' : stage;
    return (
      <button key={stage} aria-pressed={statusFilters.includes(stage)}
        title={railTip(label, tileCounts[stage])} aria-label={railTip(label, tileCounts[stage])}
        onClick={() => confirmLeaveSettings(() => confirmLeaveApplied(() => {
          toggleStatus(stage);
          showView('jobs');
        }))}>
        <Icon name={stage} /><span className="rail-label">{label}</span><span className="rail-count">{tileCounts[stage]}</span>
      </button>
    );
  };

  const settingsOpen = view === 'settings' && isAdmin;
  const railShown = !settingsOpen && (!wide || !railHidden);
  // ☰: the drawer on narrow windows; on wide ones it hides and shows the rail.
  const navShown = wide ? !railHidden : menuOpen;
  const toggleNav = () => (wide ? setRailHidden(h => !h) : setMenuOpen(o => !o));
  // What the setup wizard would still ask for, offered on the empty Jobs page.
  // With several people the app itself is set up, so only the person's own steps, unless just the AI is missing.
  const person = people.find(p => p.id === personId);
  const personStep = people.length > 1 ? firstMissingStep(person, aiReady, PERSON_STEPS) : null;
  const missingStep = personStep ?? firstMissingStep(person, aiReady);
  const initials = personName?.split(/\s+/).map(word => word[0]).slice(0, 2).join('');

  const startControls = !settingsOpen && (
    <>
      <button type="button" className="tb-icon" aria-label={navShown ? 'Hide navigation' : 'Show navigation'}
        title={navShown ? 'Hide navigation' : 'Show navigation'} aria-expanded={navShown} onClick={toggleNav}>
        <Icon name="menu" size={16} />
      </button>
      {wide && !railHidden && !squeezed && (
        <button type="button" className="tb-icon" aria-pressed={railMode === 'icons'}
          aria-label={railMode === 'icons' ? 'Expand navigation' : 'Collapse navigation'}
          title={railMode === 'icons' ? 'Expand navigation' : 'Collapse navigation'}
          onClick={() => setRailMode(m => (m === 'icons' ? 'full' : 'icons'))}>
          <Icon name={railMode === 'icons' ? 'rail-expand' : 'rail-collapse'} size={16} />
        </button>
      )}
    </>
  );

  const endControls = (
    <>
      {isAdmin && people.length > 0 && (
        <div className="tb-person">
          <span aria-hidden="true">{initials}</span>
          <select
            className="person-select"
            value={personId ?? ''}
            onChange={e => { setMenuOpen(false); handleSelectPerson(e.target.value); }}
            title="Show jobs for this person"
            aria-label="Show jobs for this person"
          >
            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="__add__">＋ Add person…</option>
          </select>
        </div>
      )}
      {desktop && (
        <button type="button" className="tb-icon tb-assistant" aria-label={assistant?.pending?.length || assistant?.signIn ? 'Assistant: waiting for you' : 'Assistant'}
          title={assistant?.signIn ? 'The assistant needs you to sign in to Claude' : assistant?.pending?.length ? 'The assistant is waiting for you' : 'Assistant'} aria-pressed={assistantOpen} onClick={() => setAssistantOpen(open => !open)}>
          <Icon name="assistant" size={16} />{(assistant?.pending?.length > 0 || assistant?.signIn) && <i className="tb-dot" />}
        </button>
      )}
      {desktop && (
        <button type="button" className="tb-icon" aria-label="Report a bug or request a feature" title="Report a bug or request a feature" onClick={() => setReporting(true)}>
          <Icon name="bug" size={16} />
        </button>
      )}
      {isAdmin && (
        <button type="button" className="tb-icon" aria-label="Settings" title="Settings" aria-pressed={settingsOpen}
          onClick={() => navigate('settings')}>
          <Icon name="settings" size={16} />
        </button>
      )}
    </>
  );

  if (wizard === undefined) return <div className="app" />;
  if (wizard) {
    return personId == null || !people.length ? <div className="app">{error && <div className="error-banner">{error}</div>}</div> : (
      <SetupWizard
        personId={wizard.adding ? null : personId}
        firstRun={wizard.firstRun}
        newPerson={wizard.newPerson}
        startStep={wizard.step}
        onAdded={switchPerson}
        onDone={next => { setWizard(null); if (next) showView(next); refresh(); }}
      />
    );
  }

  const showAssistant = assistantOpen && !isChildWindow;
  const shellClass = ['app', 'shell',
    showAssistant && 'with-assistant',
    squeezed && 'squeezed',
    settingsOpen && 'settings-mode',
    !settingsOpen && wide && railHidden && 'rail-hidden',
    !settingsOpen && iconsOnly && !railHidden && 'rail-icons'].filter(Boolean).join(' ');

  return (
    <div className={shellClass} style={{ '--assistant-set': assistantWidth + 'px' } as React.CSSProperties}>
      {!isChildWindow && slots.start && createPortal(startControls, slots.start)}
      {!isChildWindow && slots.end && createPortal(endControls, slots.end)}
      {/* What the app shows or asks from anywhere, above the page and the rail. The page under it stays usable. */}
      {(reporting || leaveCheck) && <div className="page-notices" key="notices">
        {leaveCheck && (
          <section className="add-job-form leave-check" aria-labelledby="leave-check-title"
            onKeyDown={e => { if (e.key === 'Escape') finishLeaveCheck(false); }}>
            <div className="form-title" id="leave-check-title">Are you done with this application?</div>
            <p>
              {leaveCheck.jobs.length === 1
                ? <><b>{leaveCheck.jobs[0].title}</b> at {leaveCheck.jobs[0].company} is marked Applied, but you haven't pressed Done on its application questions.</>
                : <>{leaveCheck.jobs.length} jobs are marked Applied, but you haven't pressed Done on their application questions.</>}
            </p>
            <p className="settings-hint">Press Done if you've answered everything you need to. Choose Not yet to go back and finish.</p>
            <div className="form-actions">
              <button type="button" className="primary-btn" autoFocus onClick={() => finishLeaveCheck(true)}>Done</button>
              <button type="button" className="clear-btn" onClick={() => finishLeaveCheck(false)}>Not yet</button>
            </div>
          </section>
        )}
        {reporting && <ReportPanel onClose={() => setReporting(false)} />}
      </div>}
      {whatsNew.news && <WhatsNew news={whatsNew.news} onClose={whatsNew.close} />}
      <datalist id={CUSTOM_REASONS_LIST_ID}>
        {customReasons.map(r => <option key={r} value={r} />)}
      </datalist>
      {menuOpen && railShown && <button className="nav-shade" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      {railShown && (
      <aside className={['rail', menuOpen && 'expanded', iconsOnly && 'icons'].filter(Boolean).join(' ')} onKeyDown={e => {
        if (e.key === 'Escape') setMenuOpen(false);
      }}>
        <nav aria-label="Main">
          {['Jobs', 'Companies', 'Contacts', 'Emails', 'Searches', 'Analytics'].map(label => (
            <button key={label} aria-current={view === label.toLowerCase() ? 'page' : undefined}
              title={railTip(label, railCount(label))} aria-label={railTip(label, railCount(label))}
              onClick={() => navigate(label.toLowerCase())}>
              <Icon name={label} /><span className="rail-label">{label}</span>
              {railCount(label) != null && <span className="rail-count to-verify" title="To verify">{railCount(label)}</span>}
            </button>
          ))}
        </nav>
        <nav className="stages" aria-label="Job stages">
          <h2>Stages</h2>
          <button title={railTip('All jobs', allCount) ?? (stats?.lastFound ? 'Latest found ' + stats.lastFound : undefined)}
            aria-label={railTip('All jobs', allCount)}
            onClick={() => confirmLeaveSettings(() => confirmLeaveApplied(() => { clearFilters(); showView('jobs'); }))}>
            <Icon name="layers" /><span className="rail-label">All jobs</span><span className="rail-count">{allCount}</span>
          </button>
          {MAIN_STAGES.map(stageButton)}
          <details>
            <summary title={railTip('More stages')}><Icon name="more" /><span className="rail-label">More stages</span><Icon name="down" size={16} /></summary>
            {STATUSES.filter(stage => !MAIN_STAGES.includes(stage)).map(stageButton)}
          </details>
        </nav>
      </aside>
      )}
      {error && settingsOpen && <div className="error-banner">{error} <button type="button" className="link-btn" onClick={() => setError(null)}>Dismiss</button></div>}
      {/* The Assistant below is a sibling, so their keys must differ or React leaves copies behind. */}
      {settingsOpen && (
        <SettingsPage
          key={`settings-${personId ?? 'none'}`}
          personId={personId}
          personName={personName}
          section={settingsSection}
          onSection={setSettingsSection}
          onBack={() => navigate('jobs')}
          onDirtyChange={setSettingsDirty}
          onSaved={() => { flashSaved(); refresh(); }}
          aiReady={aiReady}
          onOpenSearches={() => navigate('searches')}
          onReviewAnswers={desktop && reviewAnswers}
          canReviewAnswers={canReviewAnswers}
          onRunSetup={() => confirmLeaveSettings(() => setWizard({ step: 0 }))}
          jobCount={people.find(p => p.id === personId)?.job_count}
          onlyPerson={people.length < 2}
          onRemovePerson={handleRemovePerson}
          onLeave={leavingSettings && (() => { setLeavingSettings(null); leavingSettings.proceed(); })}
          onStay={() => setLeavingSettings(null)}
        />
      )}
      {settingsOpen && <div role="status" className={savedFlash ? 'saved-flash visible' : 'saved-flash'}>{savedFlash && '✓ Saved'}</div>}
      {!settingsOpen && (
      <main inert={menuOpen ? true : undefined} className={jobsView && !editingJob ? 'workspace' : 'secondary'}>
      <div role="status" className={savedFlash ? 'saved-flash visible' : 'saved-flash'}>{savedFlash && '✓ Saved'}</div>
      {error && <div className="error-banner">{error} <button type="button" className="link-btn" onClick={() => setError(null)}>Dismiss</button></div>}

      {jobsView && !editingJob && showEmailsNotice && (
        <EmailsNotice
          count={toVerify}
          jobCount={toVerifyJobs.length}
          unlisted={toVerifyUnlisted}
          filtered={emailsToVerify}
          onReview={() => navigate('emails')}
          onFilter={() => confirmLeaveApplied(() => { clearFilters(); setEmailsToVerify(true); setDetailOpen(false); })}
          onHide={() => setNoticeHidden({ personId, count: toVerify })}
        />
      )}

      {editJobPage && !activeCompany && (
        <div className="company-page add-job-page">
          <button className="clear-btn back-btn" onClick={closeEditJobPage}>{window.opener ? '✕ Close' : '← Back to jobs'}</button>
          <JobForm
            jobs={jobs}
            job={editJobPage}
            companies={companies}
            knownSkills={skillOptions}
            personId={editJobPage.person_id}
            canParse={aiReady}
            title={`Edit: ${editJobPage.title}`}
            submitLabel="Save changes"
            onSubmit={async (fields) => {
              if (!Object.keys(fields).length) return;
              const updated = await updateJob(editJobPage.id, fields);
              setEditJobPage(updated);
              autoDocs(editJobPage, updated);
              setJobs(prev => prev.map(j => (j.id === updated.id ? { ...j, ...updated } : j)));
              flashSaved();
            }}
            onClose={closeEditJobPage}
          />
        </div>
      )}

      {view === 'jobs' && !activeCompany && !addingJob && interviewJobId != null && !editJobPage && (
        <InterviewsPage
          jobId={interviewJobId}
          jobs={jobs}
          contacts={contacts}
          companies={companies}
          canGenerate={aiReady}
          onBack={closeInterviews}
          onOpenCompany={setActiveCompany}
          onContactsChanged={refreshContacts}
        />
      )}

      {view === 'jobs' && !activeCompany && addingJob && (
        <AddJobPage
          jobs={jobs}
          companies={companies}
          knownSkills={skillOptions}
          personId={personId}
          canParse={aiReady}
          onAdd={handleAdd}
          onClose={() => setAddingJob(false)}
        />
      )}

      {(activeCompany || view === 'companies') && <CompanySearchNotice search={companySearch} onOpenSearches={() => navigate('searches')} />}

      {activeCompany && (
        <CompanyPage
          company={
            companies.find(c => c.name === activeCompany)
            || { name: activeCompany, website: '', note: '', company_type: '', employee_count: '', ticker: '', gross_revenue: '', interview_questions: '', job_boards: '', referrals: '', not_interested: 0, favorite: 0 }
          }
          jobs={jobs.filter(j => j.company === activeCompany)}
          contacts={contacts.filter(c => c.company.toLowerCase() === activeCompany.toLowerCase())}
          personName={personName}
          onBack={() => setActiveCompany(null)}
          backLabel={view === 'companies' ? 'Back to companies' : view === 'contacts' ? 'Back to contacts' : interviewJobId != null ? 'Back to interviews' : 'Back to jobs'}
          onSave={(fields) => handleCompanySave(activeCompany, fields)}
          search={companySearch}
          isAdmin={isAdmin}
        />
      )}

      {view === 'companies' && !activeCompany && (
        <CompaniesPage
          companies={companies}
          jobs={jobs}
          personName={personName}
          isAdmin={isAdmin}
          onOpenCompany={setActiveCompany}
          onAdd={handleAddCompany}
          onSave={handleCompanySave}
          search={companySearch}
        />
      )}

      {view === 'contacts' && !activeCompany && (
        <ContactsPage
          contacts={contacts}
          companies={companies}
          isAdmin={isAdmin}
          onAdd={handleAddContact}
          onSave={handleSaveContact}
          onDelete={handleDeleteContact}
          onOpenCompany={setActiveCompany}
        />
      )}

      {view === 'emails' && !activeCompany && personId != null && (
        <EmailsPage key={`emails-${personId}`} personId={personId} jobs={jobs} onOpenSettings={section => navigate('settings', section)}
          onOpenJob={id => { showView('jobs'); clearFilters(); setSelectedId(id); setDetailOpen(true); }} />
      )}

      {view === 'searches' && !activeCompany && (
        <SearchesPage personId={personId} personName={personName} aiReady={aiReady} onOpenSettings={section => navigate('settings', section)} />
      )}

      {view === 'analytics' && !activeCompany && personId != null && (
        <AnalyticsPage key={`analytics-${personId}`} personId={personId} personName={personName} shared={people.length > 1} />
      )}

      {jobsView && editingJob && (
        <div className="company-page add-job-page">
          <button className="clear-btn back-btn" onClick={() => setEditingJob(null)}>← Back to jobs</button>
          <JobForm
            key={editingJob.id}
            jobs={jobs}
            job={editingJob}
            companies={companies}
            knownSkills={skillOptions}
            personId={personId}
            canParse={aiReady}
            title={`Edit: ${editingJob.title}`}
            submitLabel="Save changes"
            onSubmit={handleEditSave}
            onClose={() => setEditingJob(null)}
          />
        </div>
      )}

      {jobsView && !editingJob && decided && <div className="decided" role="status">
        <span>{decided.text}</span><button type="button" onClick={undoDecision}>Undo</button>
      </div>}

      {/* Hidden, not removed, while a job is edited: the table or split view, the tab and the scrolling stay. */}
      {jobsView && (
        <div style={{ display: editingJob ? 'none' : 'contents' }}>
        <JobBrowser
          key={personId}
          total={jobs.length}
          loading={!stats}
          selectedIds={checkedIds}
          onToggleSelect={toggleChecked}
          onSelectShown={on => setCheckedIds(prev => {
            const next = new Set(prev);
            for (const job of visibleJobs) if (on && canSelect(job)) next.add(job.id); else next.delete(job.id);
            return next;
          })}
          bulk={<>
            {checkedJobs.length > 0 && <BulkBar
              selected={checkedJobs}
              shownIds={new Set(visibleJobs.map(j => j.id))}
              canGenerate={aiReady}
              onMarkInterested={handleBulkInterested}
              onGenerate={queueDocs}
              onStartApplying={handleStartApplying}
              onClear={() => setCheckedIds(new Set())}
            />}
            {bulkGeneration && <BulkGeneration
              generation={bulkGeneration}
              applying={applyWaitingCount > 0}
              held={assistantHeld.current.has(personId)}
              onStop={stopDocs}
              onDismiss={() => setBulkGeneration(null)}
            />}
            {applyQueue.queue.length > 0 && <ApplicationQueue
              queue={applyQueue.queue}
              command={applyQueue.command}
              canResume={(!assistantRunning || assistantStopped) && !checkedJobs.length}
              onResume={() => startAssistant()}
              onClear={handleClearQueue}
              onSelect={id => confirmLeaveApplied(() => { setSelectedId(id); setDetailOpen(true); }, id)}
            />}
            {!checkedJobs.length && visibleJobs.length > 0 && <p className="bulk-hint"><b>Select the jobs you want to apply for.</b> Claude can then write the documents and fill in the applications.</p>}
          </>}
          selectedId={selectedId}
          detailOpen={detailOpen}
          onSelect={id => confirmLeaveApplied(() => { setSelectedId(id); setDetailOpen(true); }, id)}
          onBack={() => confirmLeaveApplied(() => setDetailOpen(false))}
          onAdd={() => confirmLeaveApplied(() => setAddingJob(true))}
          onFinishSetup={aiKnown && missingStep != null ? () => setWizard({ newPerson: personStep != null, step: missingStep }) : undefined}
          onFavorite={company => handleCompanySave(company, { favorite: !favoriteCompanies.has(company) })}
          digest={
            isAdmin && (
              <button
                className="digest"
                onClick={() => window.open(apiUrl(`/api/interested-email/preview?person=${personId}`), '_blank')}
                disabled={!jobs.some(j => j.status === 'Interested' && !flaggedCompanies.has(j.company))}
                title='Preview an email digest of every "Interested" job, ready to copy into an email'
              >
                <Icon name="eye" /> Preview digest
              </button>
            )
          }
          filters={<div className="controls job-controls">
            <FilterFlyout
              statusFilters={statusFilters}
              onToggleStatus={toggleStatus}
              levelFilter={levelFilter}
              setLevelFilter={setLevelFilter}
              levelOptions={levelOptions}
              dateFilter={dateFilter}
              setDateFilter={setDateFilter}
              customDate={customDate}
              setCustomDate={setCustomDate}
              showNotInterested={showNotInterested}
              setShowNotInterested={setShowNotInterested}
              emailsToVerify={emailsToVerify}
              setEmailsToVerify={setEmailsToVerify}
              activeCount={flyoutFilterCount}
            />
            <label className="search-box">
              <Icon name="search" />
              <input
                type="text"
                placeholder="Search jobs..." aria-label="Search jobs by number, company, title or keyword"
                value={textFilter}
                onChange={e => setTextFilter(e.target.value)}
              />
            </label>
            {statusFilters.map(s => (
              <FilterChip key={s} onRemove={() => toggleStatus(s)}>
                <span className="multi-select-dot" style={{ background: STATUS_COLORS[s] }} />
                {statusName(s)}
              </FilterChip>
            ))}
            {levelFilter && (
              <FilterChip onRemove={() => setLevelFilter('')}>Level: {levelFilter}</FilterChip>
            )}
            {dateFilter !== 'any' && (
              <FilterChip onRemove={() => setDateFilter('any')}>
                {dateFilter === 'day' ? `Found on ${customDate}` : DATE_FILTER_LABELS[dateFilter]}
              </FilterChip>
            )}
            {showNotInterested && (
              <FilterChip onRemove={() => setShowNotInterested(false)}>Incl. not-interested companies</FilterChip>
            )}
            {emailsToVerify && (
              <FilterChip onRemove={() => setEmailsToVerify(false)}>Emails to verify</FilterChip>
            )}
            {filtersActive && (
              <button className="clear-btn" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>}
          jobs={visibleJobs}
          allJobs={jobs}
          personId={personId}
          onOpenSettings={section => navigate('settings', section)}
          logos={logos}
          sort={sort}
          onSort={handleSort}
          knownSkills={skillOptions}
          promptIds={pinnedIds}
          onUpdate={handleUpdate}
          onPromptDone={id => { beforePass.current.delete(id); unpinJob(id); }}
          onDecide={handleDecide}
          onDismissDecided={() => setDecided(null)}
          onAskReasons={job => setPinnedIds(prev => new Set(prev).add(job.id))}
          onCancelReasons={cancelPass}
          onStatusFocus={holdJob}
          onStatusBlur={releaseJob}
          onDelete={handleDelete}
          onEdit={setEditingJob}
          onOpenCompany={company => confirmLeaveApplied(() => setActiveCompany(company))}
          onOpenInterviews={(job) => confirmLeaveApplied(() => setInterviewJobId(job.id))}
          onGenerate={setGenerateFor}
          generateForm={generateFor && {
            jobId: generateFor.id,
            form: <GenerateForm
              key={generateFor.id}
              job={jobs.find(j => j.id === generateFor.id) || generateFor}
              onClose={() => setGenerateFor(null)}
              onGenerate={(instructions) => {
                setGenerateFor(null);
                handleGenerateOne(generateFor, instructions);
              }}
            />,
          }}
          docsWaiting={new Set(bulkGeneration?.waiting)}
          onGenerateNow={handleGenerateOne}
          onUploadDocument={handleUploadDocument}
          onDeleteDocuments={handleDeleteDocuments}
          onSummarize={handleSummarize}
          canSummarize={aiReady}
          summarizingIds={summarizingIds}
          generatingIds={generatingIds}
          applyRows={new Map(applyQueue.queue.map(row => [row.job_id, row]))}
          flaggedCompanies={flaggedCompanies}
          favoriteCompanies={favoriteCompanies}
          companyReferrals={companyReferrals}
          isAdmin={isAdmin}
        />
        </div>
      )}

      </main>
      )}

      {showAssistant && <Assistant
        key={`assistant-${personId}`}
        state={assistant}
        width={assistantWidth}
        onWidth={setAssistantWidth}
        queue={applyQueue.queue}
        onCall={assistantCall}
        onStart={startAssistant}
        stopped={assistantStopped}
        onReview={reviewAnswers}
        canReview={canReviewAnswers}
        onHide={() => setAssistantOpen(false)}
        onSelect={id => confirmLeaveSettings(() => confirmLeaveApplied(() => { showView('jobs'); setSelectedId(id); setDetailOpen(true); }, id))}
      />}
    </div>
  );
}
