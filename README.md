# Sobot

A Chrome extension that finds startup jobs, applies to them, and queues outreach emails to the people who decide on hiring. Everything is stored locally in the browser profile.

## Install

```
npm install
npm run build
```

Then open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the `dist` folder. The dashboard opens on first install.

## Setup (dashboard)

1. **AI engine** (Settings): by default the bot uses **ChatGPT in a browser tab** with your own subscription, so no API key is needed. Sign in to chatgpt.com in the same Chrome profile and press *Test ChatGPT*. The bot keeps one pinned ChatGPT tab, opens a fresh temporary chat for every request, and works through requests one at a time. Switch the engine to *OpenAI API key* if you prefer the API (faster and steadier, billed per use).
2. **Contacts** (Settings): RocketReach and/or ContactOut keys (Apollo and Hunter are optional fallbacks).
3. **My profile**: upload the resume as a PDF. Its text is read and the empty sections fill themselves in. Then check the sections, choose the target role (Full-stack, AI engineer or both) and add salary floor and target and work authorization.
4. **Gmail** (for sending outreach): open *Emails* in the dashboard and follow the six steps there. They create a Google client ID of your own (about 5 minutes, once); after that *Connect Gmail* is one click. Sobot may send email and read the inbox; it never changes or deletes mail.

## How it works

| Part | What it does |
|---|---|
| Watchlist | Polls the public job boards (Greenhouse, Lever, Ashby, Workable) of companies you add, keeps remote roles whose title fits the target role, scores each new one against your resume. |
| Jobright | On your Jobright jobs list (Recommended, Liked, Applied), saves every remote job whose title fits the target role: title, company, Jobright match score, the employer's own apply link, description, company website and funding stage. Saved jobs can then be queued for Sobot to apply. It never clicks *Apply with Autofill* or *Apply now*; a button is clicked only if its text matches the auto-apply pattern in Settings. |
| Jobs page | A sortable list with the chosen job in a panel beside it: company facts, fit, analysis, resume, contacts, history and the posting. Each job shows company size and founding year. New jobs at companies over your limits (default: 50 people, 5 years; Settings) are kept apart under *Filtered out*, together with jobs that are not remote, have another kind of title or come from a staffing agency. They are never queued with the rest. A remote job limited to another country is kept only with a fit of 85 or more, and its work-authorization questions are left for you. Unknown size or year stays unknown until Jobright, the posting or you fill it in. |
| Autopilot | Off until you turn it on with the switch at the top. Then, every 30 minutes (Settings), Sobot reads your Jobright recommendations in a background tab and the job boards of your companies, queues the new jobs that pass your rules and applies, fresh postings first. It starts only when the profile has a target role, the two work authorization answers and a salary figure, because nearly every form asks for those. When a form asks something only the profile may answer and the profile is silent (a notice period, say), applying pauses and tells you; the job stays queued and nothing is used up. A job passes when its form is one Sobot fills by itself, the fit is at or above your minimum, it is not from a staffing agency and nothing shows the company is over your startup limits. Emails to contacts go out by themselves too, within the daily limit. Chrome has to stay open. |
| Apply queue | Opens each queued job, fills the form, and either waits for you (review mode) or submits (auto mode). A form that needs you is left open in its tab, filled as far as the bot got; *Open the form* on the job takes you to that tab. |
| Contacts | After an application, finds decision-makers through RocketReach, then ContactOut, then Apollo and Hunter if those keys are set. |
| Outreach | One switch per profile on the Emails page. *Off*: no contact search and no emails. *Write drafts*: one email per contact, sent only after you approve it. *Send by itself*: sent without approval while autopilot is on. Follow-ups after N days work the same way. |
| Follow-ups | One follow-up per person, in the same conversation, after the waiting days. Before it is written and again right before it is sent, Sobot reads the inbox: no follow-up after an answer, a bounce, your own message in the conversation, a rejection or an interview; an automatic "away" reply postpones it; mail from a colleague at the same company holds it for your approval. If the inbox cannot be read, nothing is sent. |
| Inbox | Every half hour: answers to outreach are marked, "please stop" marks the person do-not-contact, and a clear rejection or invitation moves the job to *rejected* or *interview*. Only sender, subject and Gmail's short preview are read. |

### How answers are chosen

1. **Profile rules** for identity, contact details, knockout questions and EEO questions. Knockout questions are never answered by the AI; with no profile answer the bot stops and asks you.
2. **Answer memory**: short answers you submitted before (years of experience, how you heard about the job), reused word for word. Editable under *Saved answers*. Answers written for one company ("why do you want to work here", long texts, anything naming the company) are not reused, and knockout questions are never stored.
3. **AI**, restricted to your resume text. Low-confidence answers to required questions block submission instead of guessing.

### Safety rules built in

- One application per posting, and per company + title across sources.
- After a submit click with no confirmation, the job is marked for review and never retried.
- Captchas are never bypassed: the bot pauses, you solve it, it carries on.
- Daily caps for applications and emails.

## Profiles

Each profile is a separate applicant: its own resume, knockout answers, job filters, email signature, Gmail sign-in, jobs, contacts, emails, interviews and remembered answers. Switch with *Applying as* in the sidebar or the popup. The apply queue works for one profile at a time and stops when you switch. API keys and daily caps are shared.

## Job analysis, salary and per-job resumes

- **Analyse job** reads a posting for level, years asked, must-haves, the posting's own skill terms, posted pay, company stage and size, where the profile matches, and where it has no evidence.
- **Salary to ask** is worked out per job from the profile's floor and target: inside the upper part of a posted range when there is one, otherwise the target adjusted for company stage and level. It is never below the floor, and the reasoning is shown on the job. That figure is what the bot answers when a form asks for salary expectation.
- **Resume for this job** is written from the profile's work history, skills and the "More true details" box on each role, then checked in code: company, title and dates always come from the profile; a skill that appears nowhere in the profile is removed; a bullet with a number that is not in the profile, or with a tool that job never used, is thrown out; every real role stays. Skills the posting names and the person has are added under any of their usual names (Postgres, PostgreSQL). The headline is the job's own title when the work history supports it, never a higher level. If the experience leaves out things the person did and the job asks for, it is written once more. It is rendered as a one-column, real-text PDF with standard headings that tightens itself to two pages.
- With *Write a resume for each job* on (Settings), that PDF is what gets uploaded. The job shows how many of the posting's skills the resume covers. Skills that jobs keep asking for and the profile lacks are collected under *My profile, Skills*: say where you used one and what you did, and later resumes can use it.

## History and interviews

- Every status change of a job is kept with its time (job row, *History*).
- **Interviews**: add rounds with date, stage, interviewers, link, notes and outcome, from the Interviews tab or a job row. Adding one moves the job to *interview*.
- **History**: one timeline of applications, interviews and sent emails, with a CSV export of all applications.

## About the ChatGPT engine

It drives the ChatGPT website the way you would by hand. That has limits you should know about:

- It depends on ChatGPT's page layout. When OpenAI changes the page, the selectors at the top of `src/content/chatgpt.ts` may need an update.
- It is slower than the API (roughly 15 to 60 seconds per request) and subject to your plan's message limits.
- OpenAI's terms restrict automated use of the ChatGPT website. Using it this way is your call; the API engine is the supported route.
- If ChatGPT signs you out or shows a "verify you are human" check, the bot brings the tab to the front and waits for you. It never tries to get past such checks.

## Development

```
npm run dev        # rebuild on change; the loaded extension reloads itself and reopens the dashboard
npm run check      # typecheck, unit tests and build; run before committing
npm test           # unit tests only
npm run e2e        # fills live Greenhouse / Lever / Ashby forms in a test browser; never submits
npm run ui         # dashboard, profiles, interviews and history in a test browser
npm run gpt        # ChatGPT engine against a stand-in chat page
npm run jobright   # Jobright import against pages saved under public/jobright pages
npm run flow       # the whole flow with a stand-in for every outside service: resume upload, job list, forms, contacts, emails
```

The browser tests need `npx playwright install chromium` once.

### Where things are

| Folder | What |
| --- | --- |
| `src/background` | Service worker: message router, AI, job discovery, apply queue, contacts, email |
| `src/content` | Scripts inside pages: form filling, ChatGPT, Jobright |
| `src/dashboard`, `src/popup` | React UI |
| `src/shared` | Types, storage, and the logic that is easy to test |
| `static` | Manifest, styles, icons |
| `test/unit`, `test/browser` | vitest, and Playwright scripts that load the built extension |

Project rules are in `CLAUDE.md` and `.claude/`.
