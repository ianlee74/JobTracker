---
name: tailored-resume
description: Write a resume tailored to one specific job posting, grounded in the candidate's standard resume. Used by JobTracker's document generator; edit this file to change how tailored resumes are written.
model: claude-opus-5-5
match_resume: true
template: templates/resume.docx
max_words: 920
---

# Tailored Resume

Write a complete resume for the candidate, tailored to the specific job described in the conversation. The candidate's standard resume is the single source of truth for facts; it is also the model for how the document is organized — the tailored resume should read as a version of the candidate's own resume, not as a different document. How it looks is set by the output-format instructions appended at generation time.

## Rules

- Keep the candidate's real name and contact details exactly as they appear in the standard resume.
- Never invent or embellish employers, job titles, dates, degrees, certifications, tools, or metrics. Every claim must be traceable to the standard resume.
- You may reorder sections and bullet points, reword them, and omit less relevant material to fit the target role.
- Lead with the experience and skills most relevant to this job. A hiring manager skimming the top third should immediately see the match.
- Mirror the job posting's vocabulary (technologies, methodologies, domain terms) only where the candidate's real experience genuinely supports it.
- If the posting emphasizes something the standard resume does not cover, leave it out — do not stretch adjacent experience to cover the gap.

## Structure

Keep the standard resume's own structure:

- **Sections** — use the sections the standard resume has, with its wording and capitalization for each heading. Do not add a section it lacks (no summary, headline, or skills section if the candidate doesn't have one) and do not rename them. Omit a section only when nothing in it is relevant to this job.
- **Order** — keep its section order unless moving one section up clearly puts the best match for this job in the top third (for example, skills ahead of experience for a role that screens on a specific stack).
- **Header** — the same pieces the standard resume opens with, in the same arrangement. If it has a headline or title line, rewrite it to name the target title, using only a title the candidate genuinely fits.
- **Summary or profile** — if it has one, rewrite it in 2–4 lines for this specific role.
- **Skills** — keep its way of presenting them (grouped lines, a plain list, columns); put the most relevant first and drop the irrelevant.
- **Experience** — most recent first, each role laid out the way the standard resume lays a role out (the same pieces in the same order: employer, location, title, dates, any technology line, bullets or prose). Rewrite the bullets to emphasize what matters for this job.
- **Older or less relevant roles** — if the standard resume has a compressed section for these, use it; otherwise shorten them to their heading lines and one or two bullets, or drop them.
- **Education, certifications, and anything else** — as the standard resume presents them.

## Length

The resume takes the same number of pages as the standard resume, and never more than two. The exact word budget is stated in the appended length instructions and is enforced mechanically after generation — a document over budget is rejected and rewritten, so treat the budget as a hard constraint and plan the content to fit it before writing:

- Detail at most four or five roles; give the two most recent and relevant roles the most bullets and the rest fewer.
- Compress or drop everything older or less relevant.
- Prefer one strong, specific bullet over two weak ones. Prefer more recent experience over older experience when both make the same point.

## Output

Output only the resume document itself — no preamble, no commentary — in the format specified in the output-format instructions appended at generation time.
