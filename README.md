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
| Job boards | Reads companies' public job boards directly, on its own one-minute timer, whether Autopilot is on or off: Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Gem, Rippling, Teamtailor, Personio, Workable boards it already knows, and Workday job sites of companies you follow or that a job link named. A Rippling board lists a job once per place and without text or date, so a job that could fit is read by itself for both. A Personio board is asked in English: a job the company wrote only in another language is listed without its text. SmartRecruiters and Teamtailor boards come a hundred postings at a time: a board of up to 500 is read whole, a longer one (and every Workday site) is known by its newest postings, so new jobs are found there and nothing is marked as taken down. Sobot fills and submits forms on Greenhouse, Lever, Ashby and Workable. On SmartRecruiters, Rippling and BambooHR it fills the form and leaves Submit to you (*You press Submit*). On Recruitee, Gem, Teamtailor, Personio, Workday and any other site you apply on the site yourself (*Apply yourself*) and mark the job as applied. The Jobs page can show one of these three kinds at a time. Companies you follow are read every 2 minutes, boards of known startups every 15; other boards more or less often depending on whether they post jobs for you. The first read of a board only records what is there; after that a new posting whose title and place fit is saved as a job. A posting missing from two reads in a row is marked as taken down. A site that says "too many requests" or shows a bot check is left alone for a while, and no form is opened there meanwhile. Sobot learns new boards from job links it sees. When a job site shows a job at a company (Jobright's cards today), Sobot reads that company's own board ahead of its turn, in the next round or two: job sites are slower than the boards they copy, so the card is taken as news that the company posted something. One board is moved ahead at most once in half an hour, a few boards a round. A public list of about 43,000 company boards (Greenhouse, Ashby, Lever, SmartRecruiters, Recruitee, Gem, Rippling, Teamtailor, Personio) can be switched on from the *Job boards* card on the Companies page; it is off until you do. Fit scores are given one at a time, at most 40 a day. Every posting a board lists is kept as a light record, whether it fits you or not: the *All postings* page shows them newest first, with a search, and any of them can be saved as a job. When you change your title or place filters, the kept postings are checked again and the ones that now fit become jobs marked as already open, not as new. Records of postings that were taken down are removed after 30 days. |
| Job sites | Reads the public feeds of job sites, each behind its own switch on the Sources page and off until you switch it on: Hacker News "Who is hiring?", Himalayas, We Work Remotely, Working Nomads, Remote First Jobs, Jobicy, Remote OK and Remotive. These feeds are slower than a company's own board (some are a day late on purpose), so Sobot uses them to learn which company just posted: a card with a link to the company's board teaches Sobot that board, and a card for a company whose board it knows makes that board be read at once. A fitting job at a company without a known board is kept under Jobs as *Apply yourself*, with "via" and the site's name, and its link opens the job on that site, which is what those sites ask for. Each site is read no more often than it allows (Remotive: under four times a day). A site that refuses or shows a check for robots is left alone for a day. |
| Job sites you browse | Reads the job cards on Built In, HiringCafe, Indeed, Glassdoor and LinkedIn job pages while you look at them: only what is on your screen. It never clicks, scrolls, signs in or asks the site for anything, and a test fails the build if that script could. Each site is off until you switch it on, and Chrome then asks you to allow that site; switching it off gives the permission back. The cards are used like any job site's: the company's own board is read at once when Sobot knows one, and a fitting job of another company is kept under Jobs as *Apply yourself*. Only Built In was compared with the real site so far; the others are marked "not yet tried on the real site" until a page from your own browser confirms them. LinkedIn forbids programs that read its pages and can limit or close an account for it: its switch shows that warning first. |
| Saved searches | Under a site that is on you can paste the addresses of your searches there, and let Sobot open them by itself: one background tab at a time, closed as soon as the list was read, only between 7:00 and 23:00, never while a form is being filled, no more often than every 20 minutes for a site (LinkedIn: once an hour, ten pages a day at most). Anything but the list of jobs (a sign-in page, a check for robots, an unknown page) stops that site for a day and tells you once; only time or your "Try again" ends the stop. Off for every site until you switch it on. |
| Sources page | One table of every way jobs reach Sobot: what each brought today and so far (new cards, company boards learned, boards read early, jobs kept) and how late it is, measured from the dates on its cards. The switches of the job sites are on the same page. |
| Jobright | On your Jobright jobs list (Recommended, Liked, Applied), saves every remote job whose title fits the target role: title, company, Jobright match score, the employer's own apply link, description, company website and funding stage. Saved jobs can then be queued for Sobot to apply. It never clicks *Apply with Autofill* or *Apply now*; a button is clicked only if its text matches the auto-apply pattern in Settings. |
| Jobs page | A sortable list; a click opens the job in a window over it: company facts, fit, analysis, resume, contacts, history and the posting. Each job shows the company's logo (the one the job site gave, the one on the company's own Greenhouse, Lever or Ashby job page, the one in the public list of Y Combinator companies, else the icon of the website its posting names), its size and its founding year; when nothing better is known these are read from what the posting says about its own company ("a seed-stage startup", "we are a team of 14", "founded in 2023"). A company inside your limits, or known to be at an early stage, is marked *Startup*, comes first among the new jobs, and the list can show startups only. For a company in the public list of Y Combinator companies (downloaded once a week from yc-oss.github.io) the head count, the batch, the website and the logo come from that list. New jobs at companies over your limits (default: 50 people, 5 years; Settings) are kept apart under *Filtered out*, together with jobs that are not remote, have another kind of title or come from a staffing agency. They are never queued with the rest. A remote job only for people in another country (for example "Brazil - Remote") is always left out: only remote jobs open to your own country (the United States unless your profile says otherwise) are kept. One you add by hand stays, and its work-authorization questions are left for you. Unknown size or year stays unknown until Jobright, the posting or you fill it in. |
| Autopilot | Off until you turn it on with the switch at the top. Then, every 30 minutes (Settings), Sobot reads your Jobright recommendations in a background tab, queues the new jobs that pass your rules and applies, fresh postings first. It starts only when the profile has a target role, the two work authorization answers and a salary figure, because nearly every form asks for those. When a form asks something only the profile may answer and the profile is silent (a notice period, say), applying pauses and tells you; the job stays queued and nothing is used up. A job passes when its form is one Sobot fills by itself, the fit is at or above your minimum, it is not from a staffing agency and nothing shows the company is over your startup limits. Emails to contacts go out by themselves too, within the daily limit. Chrome has to stay open. |
| Apply queue | Opens each queued job, fills the form, and either waits for you (review mode) or submits (auto mode). A form that needs you is left open in its tab, filled as far as the bot got; *Open the form* on the job takes you to that tab. On the form's page Sobot shows a bar on the right: the company, the fit score, the main technologies the posting asks for (ticked when your profile shows them) and every question of the form. All questions are read and answered first, so you see the answers before they go in; then the form is filled one question at a time. |
| Contacts | After an application, finds decision-makers through RocketReach, then ContactOut, then Apollo and Hunter if those keys are set. |
| Outreach | One switch per profile on the Emails page. *Off*: no contact search and no emails. *Write drafts*: one email per contact, sent only after you approve it. *Send by itself*: sent without approval while autopilot is on. Follow-ups after N days work the same way. An address is checked before an email is written and again before it is sent: it must be written like an address, must not be a placeholder or a "no-reply" box, and its domain must have a mail server (looked up through Google's public DNS service; only the domain's name is sent). An address that fails gets no email and is marked invalid. When Gmail itself refuses to deliver one of your emails because it finds the message suspicious, the address is left alone and Sobot sends nothing for a day. |
| Follow-ups | One follow-up per person, in the same conversation, after the waiting days. Before it is written and again right before it is sent, Sobot reads the inbox: no follow-up after an answer, a bounce, your own message in the conversation, a rejection or an interview; an automatic "away" reply postpones it; mail from a colleague at the same company holds it for your approval. If the inbox cannot be read, nothing is sent. |
| Inbox | Every half hour: answers to outreach are marked, "please stop" marks the person do-not-contact, and a clear rejection or invitation moves the job to *rejected* or *interview*. Only sender, subject and Gmail's short preview are read. |

### How answers are chosen

1. **Profile rules** for identity, contact details, knockout questions and EEO questions. Knockout questions are never answered by the AI; with no profile answer the bot stops and asks you.
2. **Answer memory**: short answers you submitted before (years of experience, how you heard about the job), reused word for word. Editable under *Saved answers*. Answers written for one company ("why do you want to work here", long texts, anything naming the company) are not reused, and knockout questions are never stored.
3. **AI**, restricted to your resume text. Low-confidence answers to required questions block submission instead of guessing.

### Safety rules built in

- One application per posting, and per company + title across sources. Right before a form opens the posting is checked once more: a closed posting, or one whose twin was already applied to, is not opened.
- Every press of Submit is written to a ledger before it happens, and the ledger is kept when a job is deleted. An opening with a press on record is never applied to again by Sobot, also when the posting is found again or the job is put back in the queue.
- After a submit click with no confirmation, the job is marked for review and never retried. The click still counts toward the day's limit.
- Autopilot applies to one job per company in 30 days (Settings; 0 switches this off). Jobs you queue yourself are not held back.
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
npm run feed       # the job feed against stand-in company boards; no real site is asked
npm run upgrade    # opens a database as versions 1, 2 and 5 left it and checks that nothing is lost
npm run sites      # the job-site feeds against stand-in sites; no real site is asked
npm run probe      # one request to a real board of each job system, read with the feed's own code; run by hand
                   # "npm run probe -- sites" does the same for the job-site feeds
```

The browser tests need `npx playwright install chromium` once.

Every build goes into `dist/`, and an extension loaded from there reloads itself. To build or test without touching the extension you really use, set `SOBOT_OUT` to another folder first.

### Where things are

| Folder | What |
| --- | --- |
| `src/background` | Service worker: message router, AI, job feed, apply queue, contacts, email |
| `src/content` | Scripts inside pages: form filling, ChatGPT, Jobright |
| `src/dashboard`, `src/popup` | React UI |
| `src/shared` | Types, storage, and the logic that is easy to test. `kinds.ts` is the one table of job systems |
| `scripts` | Icons, and `probe.mjs` (asks one real board per job system) |
| `static` | Manifest, styles, icons |
| `test/unit`, `test/browser` | vitest, and Playwright scripts that load the built extension |

Project rules are in `CLAUDE.md` and `.claude/`.
