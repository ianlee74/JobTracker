// The per-person search configuration fields, shared by core (prompt) and the renderer (Settings).

/** The fields in display and prompt order; Special instructions (search_instructions) last. */
export const SEARCH_FIELDS: { key: string; label: string; heading: string; hint: string }[] = [
  { key: "search_profile", label: "Candidate profile", heading: "Candidate profile", hint: "Background, location, education, stack and skills. Used to score fit and write each job's fit note." },
  { key: "search_requirements", label: "Hard requirements", heading: "Hard requirements", hint: "What every posting must pass: remote or location, employment type, salary floor, benefits, seniority, deal-breakers." },
  { key: "search_roles", label: "Role categories", heading: "Role categories (in priority order)", hint: "The kinds of roles to look for, most important first." },
  { key: "search_industries", label: "Industries", heading: "Industries to favor", hint: "Industries to look at first." },
  { key: "search_companies", label: "Companies to check", heading: "Companies to check every run", hint: "Employers whose careers pages are checked on every run." },
  { key: "search_avoid", label: "Avoid", heading: "Known false positives to skip", hint: "Postings that look right but aren't: titles, companies or patterns to skip." },
  { key: "search_categories", label: "Category labels", heading: "Category labels", hint: "The category values to put on added jobs." },
  { key: "search_report_extras", label: "Report extras", heading: "Report extras", hint: "Anything to call out in the end-of-run report." },
  { key: "search_instructions", label: "Special instructions", heading: "Special instructions", hint: "Anything else, such as salary-confidence rules or a one-off focus. Adds to the hard requirements; never overrides them." },
];
