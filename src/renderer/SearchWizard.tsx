import { useEffect, useRef, useState } from 'react';
import { criteriaLines, normalizeCriteria, type SearchCriteria } from '../shared/search-criteria';
import { SEARCH_FIELDS } from '../shared/search-fields';
import { draftFromResume } from './api';
import { BenefitQuestions, LocationQuestions, PayQuestions, TextQuestion } from './SearchQuestions';
import { ScheduleFields } from './SearchSettings';
import { desktop } from './desktop';
import { countryCode } from '../shared/countries';
import { applyDraft, scheduleLabel, withAnswer } from './setup';

const QUESTIONS = ['About you', 'Roles', 'Location', 'Pay and job type', 'Benefits', 'What to avoid', 'Cover letters', 'Extras'] as const;
export const FIRST_QUESTION = 1;
const LOCATION = 3;
export const REVIEW = QUESTIONS.length + 1;

/**
 * The job search questions one step at a time. Settings → Job search shows it from the start (step
 * 0, whether to read the resume) while a person's search is blank; the setup wizard shows it from
 * the first question. The values belong to the caller: onChange is its state setter, onNext may save
 * them after each question, and onFinish ends the wizard.
 */
export default function SearchWizard({ personId, value, onChange, start, autoDraft = false, aiReady, resumePath, onChooseResume, onUseResume, onOpenAi, onNext, onBack, onFinish, finishLabel, onClose, closeLabel, busy, error, schedule = false }: {
  personId: number;
  value: any;
  onChange: (update: any) => void;
  start: number;
  autoDraft?: boolean;
  aiReady: boolean;
  resumePath: string;
  onChooseResume?: () => void;
  /** Saves a newly chosen resume before it is read; false stops there. */
  onUseResume?: () => Promise<boolean>;
  onOpenAi?: () => void;
  onNext?: () => Promise<boolean>;
  onBack?: () => void;
  onFinish: () => void;
  finishLabel: string;
  onClose: () => void;
  closeLabel: string;
  busy: boolean;
  error?: string | null;
  schedule?: boolean;
}) {
  const [step, setStep] = useState(start);
  // Changing one answer from the review goes straight back to it.
  const [toReview, setToReview] = useState(false);
  const [answerMyself, setAnswerMyself] = useState(false);
  const [draft, setDraft] = useState<{ status: 'idle' | 'busy' | 'done' | 'failed'; error?: string; nothing?: boolean }>({ status: 'idle' });
  const [drafted, setDrafted] = useState<ReadonlySet<string>>(new Set());
  // Where the resume suggests something other than the answer already there.
  const [suggested, setSuggested] = useState<Record<string, string>>({});
  const touched = useRef(new Set<string>());
  const latest = useRef(value);
  latest.current = value;
  // Bumped to drop a draft that is still running when the wizard closes.
  const run = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const startDraft = async () => {
    const mine = ++run.current;
    setDraft({ status: 'busy' });
    try {
      const r = await draftFromResume(personId, latest.current);
      if (mine !== run.current) return;
      const applied = applyDraft(latest.current, r.fields, touched.current);
      onChange(applied.value);
      setDrafted(new Set(applied.filled));
      setSuggested(applied.suggested);
      setDraft({ status: 'done', nothing: !applied.filled.length && !Object.keys(applied.suggested).length });
    } catch (err) {
      if (mine === run.current) setDraft({ status: 'failed', error: err.message });
    }
  };
  useEffect(() => {
    if (autoDraft) startDraft();
    return () => { run.current++; };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [step]);
  // Countries start as the person's own: the resume's, else the computer's. Clearing them sticks.
  const askedCountry = useRef(false);
  useEffect(() => {
    if (step === LOCATION) askedCountry.current = true;
    if (!askedCountry.current || draft.status === 'busy' || touched.current.has('country') || latest.current.search_criteria.countries.length) return;
    (async () => {
      const code = countryCode(await desktop?.call('country').catch(() => '')) || countryCode(new Intl.Locale(navigator.language).region);
      if (!code || touched.current.has('country')) return;
      onChange((now: any) => (now.search_criteria.countries.length ? now : { ...now, search_criteria: { ...now.search_criteria, countries: [code] } }));
    })();
  }, [step, draft.status]);

  const edited = (key: string) => {
    touched.current.add(key);
    if (drafted.has(key)) setDrafted(new Set([...drafted].filter(k => k !== key)));
  };
  const set = (key: string, v: string) => { edited(key); onChange((now: any) => ({ ...now, [key]: v })); };
  const setCriteria = (patch: Partial<SearchCriteria>) => {
    if ('area' in patch) edited('area');
    if ('countries' in patch) edited('country');
    onChange((now: any) => ({ ...now, search_criteria: { ...now.search_criteria, ...patch } }));
  };

  const keepMine = (key: string) => setSuggested(({ [key]: _, ...rest }) => rest);
  const suggest = {
    values: suggested,
    keep: keepMine,
    use: (key: string) => {
      const answer = suggested[key];
      onChange((now: any) => withAnswer(now, key, answer));
      setDrafted(new Set([...drafted, key]));
      keepMine(key);
    },
  };

  const useResume = aiReady && Boolean(onChooseResume) && !answerMyself;
  const next = async () => {
    if (busy) return;
    if (step === REVIEW) return onFinish();
    if (step === 0) {
      if (useResume) {
        if (onUseResume && !(await onUseResume())) return;
        startDraft();
      }
      return setStep(FIRST_QUESTION);
    }
    if (onNext && !(await onNext())) return;
    setStep(toReview ? REVIEW : step + 1);
    setToReview(false);
  };
  const back = () => {
    setToReview(false);
    if (step > (onBack ? FIRST_QUESTION : 0)) setStep(step - 1);
    else onBack?.();
  };

  const text = (field: string, rows: number, label?: string) => (
    <TextQuestion key={field} field={field} label={label} rows={rows} value={value[field]} onChange={v => set(field, v)} drafted={drafted} suggest={suggest} />
  );
  const c: SearchCriteria = value.search_criteria;
  const criteria = { value: c, onChange: setCriteria, drafted, suggest };
  const canDraft = aiReady && resumePath && draft.status === 'idle' && step < REVIEW;
  const noProfile = !value.search_profile.trim() && !suggested.search_profile && !touched.current.has('search_profile');
  const found = [
    drafted.size > 0 && 'Your resume filled in some answers. Check the ones marked "From your resume".',
    Object.keys(suggested).length > 0 && 'Your own answers are kept, with a suggested improvement below each one to use or turn down.',
  ].filter(Boolean).join(' ') || (draft.nothing ? "Your resume didn't suggest any changes to your answers." : '');
  // Suggestions not yet used or turned down, by question.
  const waiting = [['search_profile'], ['search_roles', 'search_industries'], ['area'], [], [], [], [], ['search_categories']].map(keys => keys.some(k => suggested[k]));

  let title = '';
  let lead = '';
  let body: any = null;
  if (step === 0) {
    title = 'Set up your job search';
    lead = 'A few questions about what you want, so searches bring back jobs worth your time. You can skip any of them and change your answers later.';
    body = (
      <>
        <div className="q-cards" role="radiogroup" aria-label="How to start">
          <label className={`q-card${useResume ? ' on' : ''}`}>
            <input type="radio" name="search-start" checked={useResume} disabled={!aiReady} onChange={() => setAnswerMyself(false)} />
            <span>Start from my resume<span className="setup-hint">The AI reads it once and suggests answers for you to check: your background, roles, industries, job categories and area. Answers you already have stay, with suggested improvements beside them. Searches never get the resume itself.</span></span>
          </label>
          <label className={`q-card${useResume ? '' : ' on'}`}>
            <input type="radio" name="search-start" checked={!useResume} onChange={() => setAnswerMyself(true)} />
            <span>I'll answer myself<span className="setup-hint">The same questions, without suggestions.</span></span>
          </label>
        </div>
        {!aiReady && <p className="setup-notice">Reading your resume needs an AI provider. {onOpenAi && <button type="button" className="link-btn" onClick={onOpenAi}>Set one up</button>}</p>}
        {useResume && (
          <div className="q-line">
            <span title={resumePath || undefined}>{resumePath ? <span className="settings-ok">✓ {resumePath.split(/[\\/]/).pop()}</span> : 'No resume chosen yet.'}</span>
            <button type="button" className="clear-btn" onClick={onChooseResume}>{resumePath ? 'Choose another…' : 'Choose file…'}</button>
          </div>
        )}
      </>
    );
  } else if (step === 1) {
    title = 'About you';
    lead = 'Searches use this to judge how well a job fits, and to explain why.';
    body = text('search_profile', 7, 'Your background');
  } else if (step === 2) {
    title = 'What roles are you looking for?';
    body = <>{text('search_roles', 5, 'Roles')}{text('search_industries', 4)}</>;
  } else if (step === LOCATION) {
    title = 'Where do you want to work?';
    body = <LocationQuestions {...criteria} />;
  } else if (step === 4) {
    title = 'Pay and job type';
    body = <PayQuestions {...criteria} />;
  } else if (step === 5) {
    title = 'Which benefits matter?';
    body = <BenefitQuestions {...criteria} />;
  } else if (step === 6) {
    title = 'Anything to avoid, or insist on?';
    body = <>{text('search_avoid', 4)}{text('search_requirements', 4)}</>;
  } else if (step === 7) {
    title = 'How should your cover letters read?';
    lead = 'Fine to leave blank. You can still add instructions for a single job when you generate its documents.';
    body = text('cover_letter_instructions', 6);
  } else if (step === 8) {
    title = 'Optional extras';
    lead = 'Fine to leave blank.';
    body = <>{text('search_categories', 4)}{text('search_report_extras', 3)}{text('search_instructions', 3)}
      {schedule && <div className="q"><div className="q-label">Automatic search</div><ScheduleFields value={value} onChange={(patch: any) => onChange((now: any) => ({ ...now, ...patch }))} /></div>}</>;
  } else {
    title = 'Check your answers';
    // Each question's own part of the requirements, worded as the search will read them.
    const lines = (part: Partial<SearchCriteria>) => {
      const { must, nice } = criteriaLines(normalizeCriteria(part));
      return [...must, ...nice.map(l => `Nice to have: ${l}`)].join('\n');
    };
    // Labelled when a question has more than one field.
    const texts = (...keys: string[]) => keys.filter(k => value[k].trim())
      .map(k => (keys.length > 1 ? `${SEARCH_FIELDS.find(f => f.key === k)!.label}:\n` : '') + value[k].trim()).join('\n');
    const answers = [
      texts('search_profile'),
      texts('search_roles', 'search_industries'),
      lines({ workplace: c.workplace, countries: c.countries, area: c.area, distance: c.distance, travel: c.travel }),
      lines({ salary_min: c.salary_min, salary_period: c.salary_period, salary_unlisted: c.salary_unlisted, employment: c.employment }),
      lines({ benefits: c.benefits, extras: c.extras }),
      texts('search_avoid', 'search_requirements'),
      texts('cover_letter_instructions'),
      [texts('search_categories', 'search_report_extras', 'search_instructions'), schedule && value.search_enabled && value.days.length ? `Search automatically ${scheduleLabel(value)}` : ''].filter(Boolean).join('\n'),
    ];
    body = (
      <div className="setup-summary">
        {QUESTIONS.map((label, i) => (
          <div key={label}><span className="setup-hint">{label}</span><span className="q-answer">{answers[i] || <span className="setup-hint">Not answered</span>}{waiting[i] && <span className="q-waiting">Has a suggestion from your resume</span>}</span>
            <button type="button" className="link-btn" aria-label={`Change ${label}`} onClick={() => { setToReview(true); setStep(i + 1); }}>Change</button></div>
        ))}
      </div>
    );
  }

  return (
    <form className="setup-pane" noValidate onSubmit={e => { e.preventDefault(); next(); }}>
      <div className="setup-scroll" key={step}>
        <div className="setup-body">
          {error && <div className="error-banner" role="alert">{error}</div>}
          {step > 0 && <span className="setup-hint">{step === REVIEW ? 'Last step' : `Question ${step} of ${QUESTIONS.length}`}</span>}
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {lead && <p>{lead}</p>}
          <div role="status" className="q-status">
            {step > 0 && (draft.status === 'busy' ? <span><span className="spinner" aria-hidden="true" /> Reading your resume… You can start answering.</span>
              : draft.status === 'failed' ? <p className="setup-notice">Couldn't read your resume: {draft.error} <button type="button" className="link-btn" onClick={startDraft}>Try again</button>, or answer yourself.</p>
              : draft.status === 'done' ? (step === FIRST_QUESTION && (noProfile
                ? <p className="setup-notice">The AI didn't write a background from your resume. <button type="button" className="link-btn" onClick={startDraft}>Try again</button>, or write your own.</p>
                : <span className="settings-ok">{found}</span>))
              : canDraft && !answerMyself && <button type="button" className="link-btn" onClick={() => { touched.current.clear(); startDraft(); }}>Suggest answers from my resume</button>)}
          </div>
          {body}
        </div>
      </div>
      <footer>
        {(step > 0 || onBack) && <button type="button" className="clear-btn" disabled={busy} onClick={back}>Back</button>}
        <span className="setup-gap" />
        <button type="button" className="link-btn" disabled={busy} onClick={onClose}>{closeLabel}</button>
        <button type="submit" className="primary-btn" disabled={busy || (step === 0 && useResume && !resumePath)}>{step === REVIEW ? (busy ? 'Saving…' : finishLabel) : toReview ? 'Back to your answers' : 'Next'}</button>
      </footer>
    </form>
  );
}
