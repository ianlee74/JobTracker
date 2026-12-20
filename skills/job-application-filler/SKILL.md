---
name: job-application-filler
description: Fills out an online job application form in the browser from the person's standard application answers kept by JobTracker, pausing after each page and collecting new questions to add to the answers. Use when asked to fill in, complete or continue a job application form on a web page, or when a JobTracker Apply prompt is pasted. Not for writing cover letters, editing resumes or searching for jobs.
---

# Job application filler

Fill the job application open in the browser from the person's standard application answers.

## Where the answers come from

- Pasted from JobTracker's Apply tab: the answers, the job and the files to attach are in the prompt itself, under "My standard answers".
- In Claude Code or Claude Desktop with JobTracker's tools: call `get_application_profile` with the job's id (find it with `list_jobs` if you weren't given one). It returns the answers, the job's application URL and the paths of the files to attach.

## Before filling anything

- Open the application page if it isn't open already.
- If the site needs the person to sign in or create an account, stop and let them do it. Never type a password.

## Filling a page

- A question matches a standard answer when it means the same thing, even if worded differently.
- Fit the answer to the field: for a dropdown, radio button or checkbox, pick the option that means the same as the standard answer. If no option fits, treat the question as new.
- No standard answer, but known facts about the person (from the answers, the resume or this chat) clearly settle it: fill it in and mark it "inferred" in the report, with the fact it rests on. If the facts only suggest an answer, leave the field blank and give the suggestion in the report for them to confirm.
- Never infer salary answers, legal attestations (debarment, background check, certifications, signatures) or disability status. If the standard answers don't settle them, ask.
- Any other new question: leave the field blank and note the question's exact wording. Never make up an answer, even for a required field.
- Resume details (dates, employers, job titles, skills, education) come from the resume listed for this job. If you can't read it, ask the person for it.
- Attach the listed resume and cover letter where the form asks for them. If you can't upload local files, say which field needs which file and let the person attach it.

## After each page

Stop and report, then wait for the person's go-ahead before clicking Next, Continue or Save:

```
Page 2 of 4: Work eligibility
Filled:
- Are you authorized to work in the US? -> Yes
- Desired salary -> 120,000
Inferred (please check):
- Are you at least 18? -> Yes (known age)
Left blank (new):
- "Are you willing to travel up to 25%?"
OK to continue to the next page?
```

If the person gives an answer for a blank field, fill it in and show the report again. Never click the final Submit: the person submits.

## After the last page

If there were new questions:

1. List them all, including inferred ones, with any answers the person gave along the way, and offer to add them to their standard answers. Ask for the answers still missing.
2. Once they agree:
   - With JobTracker's tools: save them with `save_application_answers`, each under the answers file's section it fits best.
   - Without them: give the new entries as Markdown table rows (`| Question | Answer |`) grouped under the answers file's section headings, for the person to paste into the file.

If there were none, say so.

Once the person says they've submitted, and JobTracker's tools are available, set the job's status to "Applied" with `update_job`, recording any salary they asked for as `proposed_salary`.
