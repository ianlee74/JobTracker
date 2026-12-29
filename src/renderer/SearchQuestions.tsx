import { useId, useState, type ReactNode } from 'react';
import { BENEFITS, EMPLOYMENT, TRAVEL, WORKPLACES, type Level, type SearchCriteria } from '../shared/search-criteria';
import { COUNTRIES, countryName } from '../shared/countries';
import { SEARCH_FIELDS } from '../shared/search-fields';

// The job search questions, used by Settings → Job search and the job search wizard. `drafted`
// holds the keys whose value came from the resume and hasn't been edited since.

type Options = readonly (readonly [string, string])[];
type CriteriaProps = { value: SearchCriteria; onChange: (patch: Partial<SearchCriteria>) => void; drafted?: ReadonlySet<string>; suggest?: Suggest };
/** Answers from the resume that differ from the user's own, by key, and what happens to each. */
export type Suggest = { values: Record<string, string>; use: (key: string) => void; keep: (key: string) => void };

const EXAMPLES: Record<string, string> = {
  search_profile: 'Ten years in customer support, the last four leading a team. Zendesk, SQL, fluent Spanish.',
  search_roles: '- Support manager\n- Customer success manager',
  search_industries: '- Healthcare\n- Education',
  search_requirements: '- No night shifts\n- Visa sponsorship',
  search_avoid: '- Staffing agencies\n- Commission-only sales',
  search_categories: '- Support\n- Customer success\n- Dream company',
  search_report_extras: '- Good jobs that just missed my minimum pay\n- Companies hiring for many roles like mine',
  cover_letter_instructions: '- Keep it to three short paragraphs\n- Mention that I volunteer as a mentor\n- Friendly, not formal',
  search_instructions: '- This month, look at smaller companies first',
};

const FromResume = () => <span className="q-drafted">From your resume</span>;

/** A better answer from the resume, under the user's own, which stays until they choose. */
function Suggestion({ field, label, suggest }: { field: string; label: string; suggest?: Suggest }) {
  const text = suggest?.values[field];
  if (!text) return null;
  return (
    <div className="q-suggest" role="group" aria-label={`Suggested ${label}`}>
      <span className="q-hint">Suggested, using your resume and your answer</span>
      <div className="q-suggest-text">{text}</div>
      <div className="q-line">
        <button type="button" className="clear-btn" onClick={() => suggest!.use(field)}>Use this</button>
        <button type="button" className="link-btn" onClick={() => suggest!.keep(field)}>Keep mine</button>
      </div>
    </div>
  );
}

/** One free-text search field, with its hint above and an example inside. */
export function TextQuestion({ field, label, rows = 3, value, onChange, drafted, suggest }: { field: string; label?: string; rows?: number; value: string; onChange: (v: string) => void; drafted?: ReadonlySet<string>; suggest?: Suggest }) {
  const f = SEARCH_FIELDS.find(x => x.key === field)!;
  const id = `settings-${field}`;
  return (
    <div className="q">
      <div className="q-label"><label htmlFor={id}>{label ?? f.label}</label>{drafted?.has(field) && <FromResume />}</div>
      <span className="q-hint" id={`${id}-hint`}>{f.hint}</span>
      <textarea id={id} aria-describedby={`${id}-hint`} rows={rows} placeholder={`For example:\n${EXAMPLES[field]}`} value={value} onChange={e => onChange(e.target.value)} />
      <Suggestion field={field} label={label ?? f.label} suggest={suggest} />
    </div>
  );
}

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="q">
      <legend>{label}</legend>
      {hint && <span className="q-hint">{hint}</span>}
      <div className="q-picks">{children}</div>
    </fieldset>
  );
}

function Picks({ label, hint, options, value, onChange }: { label: string; hint?: string; options: Options; value: readonly string[]; onChange: (v: any) => void }) {
  return (
    <Group label={label} hint={hint}>
      {options.map(([k, text]) => (
        <label key={k} className="q-pick">
          <input type="checkbox" checked={value.includes(k)} onChange={e => onChange(options.map(([o]) => o).filter(o => (o === k ? e.target.checked : value.includes(o))))} />
          <span>{text}</span>
        </label>
      ))}
    </Group>
  );
}

function Radios({ options, value, onChange, label }: { options: Options; value: string; onChange: (v: any) => void; label?: string }) {
  const name = useId();
  return (
    <div className="q-picks" role="radiogroup" aria-label={label}>
      {options.map(([k, text]) => (
        <label key={k} className="q-pick"><input type="radio" name={name} checked={value === k} onChange={() => onChange(k)} /><span>{text}</span></label>
      ))}
    </div>
  );
}

const numberOrNull = (text: string) => (text === '' ? null : Number(text));

export function LocationQuestions({ value: c, onChange, drafted, suggest }: CriteriaProps) {
  const id = useId();
  const commutes = !c.workplace.length || c.workplace.some(w => w !== 'remote');
  return (
    <>
      <Picks label="Where would you work?" hint="Tick every arrangement you'd accept. With none ticked, any is fine." options={WORKPLACES} value={c.workplace} onChange={workplace => onChange({ workplace })} />
      <div className="q">
        <div className="q-label"><label htmlFor={`${id}-country`}>Which countries would you work in?</label>{drafted?.has('country') && <FromResume />}</div>
        <span className="q-hint">Add every country you'd take a job in. With none listed, any is fine.</span>
        <div className="q-line">
          {c.countries.map(code => (
            <button key={code} type="button" className="q-chip" aria-label={`Remove ${countryName(code)}`} title="Remove" onClick={() => onChange({ countries: c.countries.filter(x => x !== code) })}>{countryName(code)} <span aria-hidden="true">✕</span></button>
          ))}
          <select id={`${id}-country`} value="" onChange={e => onChange({ countries: [...c.countries, e.target.value] })}>
            <option value="" disabled>Add a country…</option>
            {COUNTRIES.filter(([code]) => !c.countries.includes(code)).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </div>
      </div>
      <div className="q">
        <div className="q-label"><label htmlFor={`${id}-area`}>Where do you live?</label>{drafted?.has('area') && <FromResume />}</div>
        <span className="q-hint">City and state is enough. Some remote jobs only hire in certain states.{commutes && c.countries.length > 1 && ' The commute applies only to jobs in your own country.'}</span>
        <div className="q-line">
          <input id={`${id}-area`} type="text" placeholder="Nashville, TN" value={c.area} onChange={e => onChange({ area: e.target.value })} />
          {commutes && <label className="q-inline">Commute up to <input type="number" min={1} value={c.distance ?? ''} onChange={e => onChange({ distance: numberOrNull(e.target.value) })} /> miles</label>}
        </div>
        <Suggestion field="area" label="home area" suggest={suggest} />
      </div>
      <Group label="How much travel is OK?"><Radios label="Travel" options={TRAVEL} value={c.travel} onChange={travel => onChange({ travel })} /></Group>
    </>
  );
}

export function PayQuestions({ value: c, onChange }: CriteriaProps) {
  const id = useId();
  return (
    <>
      <div className="q">
        <div className="q-label"><label htmlFor={`${id}-pay`}>What's the least you'd accept?</label></div>
        <span className="q-hint">Leave it blank for no minimum.</span>
        <div className="q-line">
          <span className="q-inline">$ <input id={`${id}-pay`} className="q-pay" type="number" min={0} step="any" value={c.salary_min ?? ''} onChange={e => onChange({ salary_min: numberOrNull(e.target.value) })} /></span>
          <Radios label="Paid" options={[['year', 'a year'], ['hour', 'an hour']]} value={c.salary_period} onChange={salary_period => onChange({ salary_period })} />
        </div>
      </div>
      {c.salary_min != null && (
        <Group label="When a posting doesn't list its pay"><Radios label="Pay not listed" options={[['flag', 'Keep it, marked to check'], ['skip', 'Skip it']]} value={c.salary_unlisted} onChange={salary_unlisted => onChange({ salary_unlisted })} /></Group>
      )}
      <Picks label="What type of job?" hint="With none ticked, any is fine." options={EMPLOYMENT} value={c.employment} onChange={employment => onChange({ employment })} />
    </>
  );
}

const LEVELS: Options = [['must', 'Must have'], ['nice', 'Nice to have'], ['', "Doesn't matter"]];

export function BenefitQuestions({ value: c, onChange }: CriteriaProps) {
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    onChange({ extras: [...c.extras, { text: text.trim(), level: 'must' }] });
    setText('');
  };
  return (
    <div className="q">
      <span className="q-hint">Many postings don't list every benefit. If one doesn't mention a must-have, the job is kept with a note to check it.</span>
      <div className="q-levels">
        {BENEFITS.map(([k, label]) => (
          <div key={k}><span>{label}</span><Radios label={label} options={LEVELS} value={c.benefits[k]} onChange={(level: Level) => onChange({ benefits: { ...c.benefits, [k]: level } })} /></div>
        ))}
        {c.extras.map((x, i) => (
          <div key={i}>
            <span>{x.text}</span>
            <div className="q-line">
              <Radios label={x.text} options={LEVELS.slice(0, 2)} value={x.level} onChange={level => onChange({ extras: c.extras.map((y, j) => (j === i ? { ...y, level } : y)) })} />
              <button type="button" className="link-btn" aria-label={`Remove ${x.text}`} onClick={() => onChange({ extras: c.extras.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          </div>
        ))}
      </div>
      <div className="q-line">
        {/* Text left in the box counts too, so moving on without Add doesn't lose it. */}
        <input type="text" aria-label="Add your own" placeholder="Add your own, such as parental leave or tuition help" value={text} onChange={e => setText(e.target.value)}
          onBlur={add} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button type="button" className="clear-btn" disabled={!text.trim()} onClick={add}>Add</button>
      </div>
    </div>
  );
}
