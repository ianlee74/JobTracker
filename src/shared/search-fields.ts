// The per-person search configuration fields, shared by core (prompt) and the renderer (Settings).

/** The fields in display and prompt order; Cover letter instructions are for generated documents only. Special instructions (search_instructions) last. */
export const SEARCH_FIELDS: { key: string; label: string; heading: string; hint: string }[] = [
  { key: "search_profile", label: "Candidate profile", heading: "Candidate profile", hint: "Background, education, experience and skills. Used to judge how well each job fits and to explain why." },
  { key: "search_requirements", label: "Other requirements", heading: "Hard requirements", hint: "Anything else every job must pass, such as seniority, visa sponsorship or a security clearance. Location, pay, job type and benefits have their own settings." },
  { key: "search_roles", label: "Role categories", heading: "Role categories (in priority order)", hint: "The kinds of roles to look for, most important first." },
  { key: "search_industries", label: "Industries", heading: "Industries to favor", hint: "Industries to look at first." },
  { key: "search_avoid", label: "Avoid", heading: "Known false positives to skip", hint: "Jobs to skip: titles, companies, or postings that look right but aren't." },
  { key: "search_categories", label: "Job categories", heading: "Category labels", hint: "The search puts one of these on each job it adds. You see it in the Category column in Jobs, where you can sort and search by it. Left blank, the AI makes up its own." },
  { key: "search_report_extras", label: "Also tell me about", heading: "Report extras", hint: "Each search ends with a short report, shown when you click the search in Searches. List anything else it should mention." },
  { key: "cover_letter_instructions", label: "Cover letter instructions", heading: "Cover letter instructions", hint: "How to write every cover letter JobTracker generates, such as tone, length, or points to always make or leave out. Searches don't use these." },
  { key: "search_instructions", label: "Special instructions", heading: "Special instructions", hint: "Anything else, such as salary-confidence rules or a one-off focus. Adds to the hard requirements; never overrides them." },
];

/** The fields a search reads: all but the cover letter instructions. */
export const SEARCH_PROMPT_FIELDS = SEARCH_FIELDS.filter((f) => f.key !== "cover_letter_instructions");
