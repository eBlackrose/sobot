# Where Sobot stands

Written 2026-12-08, updated 2026-12-10. Version 0.2.0. Everything described below is built, tested against stand-in sites and loaded in `dist/`. The feed's reading code was tried once against real boards (`npm run probe`, 2026-12-09). What is missing is proof from real use: no measured days of the feed, no full unattended day, and no submit pressed by Sobot on a real form.

## Changed on 2026-12-10

- **Address check before an email is written or sent.** The shape of the address, placeholder and no-reply boxes, common typos of mail domains, and whether the domain has a mail server at all (asked from a public DNS service; only the domain is sent, and the answer is kept a week). Only a certain "no" stops an email. This cannot tell whether one person's mailbox exists.
- **A day's pause when Gmail blocks one of your own emails as suspicious.** The contact is left alone, follow-ups for it stop, and the Emails page says until when nothing is sent. The wording Gmail uses was taken from one bounce; it is not proven on a second one.
- **A full sidebar on application forms** in place of the small panel: fit score, the reason, startup facts, main technologies (the ones you have and the ones you lack), and every question on the form with its answer before filling starts.
- **Places are typed letter by letter** until the list shows them, then the matching entry is clicked; an entry without the city is never taken. Tried on live Ashby, Greenhouse and Lever forms with a made-up person.
- **Two fills of one form can no longer run side by side** (it listed every question twice and hung on "Filling…").
- Outreach is written from the company's own website; a job opens in a window; All postings has a filter bar and logos; the dashboard is dark and lists the newest jobs first; startup boards are read every few minutes.

## What works, and how far it is proven

"Tests" means the unit tests (`npm test`) and the stand-in browser tests (`npm run flow`, `ui`, `gpt`, `feed`). A stand-in test proves that the steps fit together. It does not prove that the real service answers the same way.

| Area | What it does today | Proven by | Not proven |
|---|---|---|---|
| Profile and resume | PDF upload, text read into the profile, several profiles with their own data | Unit tests, `flow`, `ui` | – |
| Fit rules | Title, remote and country rules (`misfit`; a job for people in another country is always left out), startup size and age limits, stage, size and founding year read from the posting's own words (`signsIn`), agency detection | Unit tests | How often real postings say these things |
| Logos and startup facts | The picture a job site gives (Jobright, Himalayas, Remote OK, Remotive, Jobicy); the logo on the company's own Greenhouse, Lever or Ashby page, read once per company (`enrich.ts`); size, batch, website and logo from the public list of YC companies, by company name; else the icon of the website named in the posting (`siteGuess`), else a letter | Unit tests; the parsers were tried once on the real list (5,074 companies kept) and on four real board pages (2026-12-09) | The round itself in a real browser over days; a company that shares its name with a YC company gets that one's facts |
| Jobright import | Reads Recommended, Liked and Applied in a background tab; saves title, company, score, apply link, company facts | Unit tests on saved pages, `flow` with a made-up list | The live site. Its terms forbid automated reading (see Risks) |
| Job feed | Reads company boards on a one-minute timer; see "Job feed status" below | Unit tests, `feed`, `flow`, `ui`; `probe` for the shape of real answers | Days of running against the real sites |
| Job analysis, salary to ask, resume per job | Analysis of the posting, a salary figure with reasons, a resume checked in code against the profile | Unit tests (`guardResume`, salary), `gpt` with a stand-in ChatGPT page, `flow` | chatgpt.com and the OpenAI API for real |
| Apply queue | One job at a time: open the form, answer from profile, memory, then AI; submit or wait for you; a sidebar on the form with fit score, main technologies and every question | `flow` (stand-in Lever form), `e2e` (fills live Greenhouse, Lever and Ashby forms with a made-up person, places typed letter by letter, never submits) | A real submit. Workable has no browser test. Rippling, SmartRecruiters and BambooHR forms are recognised but never tested |
| Autopilot | Timer, Jobright import, queueing by `autoApply`, daily limit, pause when the profile lacks an answer | `flow` | A full unattended day |
| Contacts | RocketReach, ContactOut, Apollo, Hunter in that order | `flow` with Hunter only; two parsing tests | RocketReach, ContactOut and Apollo requests have no test |
| Emails | One email per contact, written for the reader (founder, engineer, recruiter), five shapes, style check, signature with LinkedIn and portfolio; sending with caps, hours and gaps; an address is checked (shape, placeholder, mail server of the domain) before writing and before sending; a day's pause when Gmail blocks an email as suspicious | Unit tests, `flow` | Real Gmail sending is proven only by your own use on 2026-12-08 |
| Inbox and follow-ups | Reads the inbox before any follow-up; notices answers, bounces, rejections, invitations | Unit tests (`verdict`), `flow` | Real Gmail reading at volume |
| Interviews and history | Rounds per job, one timeline, CSV export | `ui` | – |
| Backup | Export and import of all data | – | No test presses Export or Import |
| Database upgrade | Data saved by older versions is carried over when a new version opens it | `upgrade` (a database as versions 1, 2 and 5 left it) | – |

## The job feed

Plan: [job-scraper-plan.md](job-scraper-plan.md).

Status is in [Job feed status](#job-feed-status) at the end of this document. What comes next is in [Next](#next).

## Known defects outside the job feed

Found by reading the code on 2026-12-08. Numbers 5 and 6 were fixed on 2026-12-09 by the applied ledger; the others are open. None was caused by the feed work.

| # | Defect | Effect | Suggested fix |
|---|---|---|---|
| 1 | "Rewrite" on a follow-up draft writes a new first email | The person gets a second "first" email outside the conversation, unless the inbox check catches it | Pass the step and the earlier email to `draftFor` |
| 2 | "Send now" does not go through `sendApproved()` | It skips business hours, the warm-up limit, the gap between emails, the hold on unverified addresses and the outreach-off switch | Decide: either "Send now" means "ignore the pacing" and says so, or it only moves the email to the front of the line |
| 3 | One inbox read that keeps failing stops every later inbox check | Answers go unnoticed and follow-ups stop for that profile, for up to 45 days | Catch per row, stamp the failed row so it goes to the back |
| 4 | Emails, cover letters and free-text answers are not fact-checked in code | Only resumes are (`guardResume`). In "send by itself" mode an email leaves unread | A small check of figures and employers against the profile before sending |
| 5 | **Fixed.** A job deleted by hand, or a "Needs you" job set back to queued, could be applied to again | The only never-apply-twice record was the job row | Every press of Submit is now written to a ledger before it happens; the ledger outlives the job row |
| 6 | **Fixed.** The daily limit counted confirmed submits only | A site whose thank-you page is not recognised could take more applications than the limit | The limit counts ledger rows: every press, confirmed or not |
| 7 | An email stuck in "sending" (the browser stopped mid-send) has no button | It stays there | Offer "Check and resend" after 10 minutes |
| 8 | Why background sending is waiting is saved but never shown | Approved emails wait without a visible reason | Show the saved line on the Emails page |
| 9 | `npm run e2e` cannot fail; `npm run jobright` passes with nothing to test on a fresh clone; `ui` and `gpt` read one live Lever board | Weak tests | Exit codes; a made-up saved page; a stand-in board |
| 10 | The default for outreach is "send by itself" | A new profile emails without approval once autopilot is on | Default to "write drafts" |
| 11 | A required place question on an Ashby form is read as optional | It is filled all the same, but a fill that fails there is not flagged as needing you | Read Ashby's own mark for required questions |
| 12 | All email leaves from one Gmail account | One block by Gmail stops all outreach for a day, and the account's standing carries every email | Several sending mailboxes on a domain of your own, each with its own daily limit (see "Under discussion") |

Smaller things (stale wording in the README and on some pages, unused settings) are listed in the code review notes and are not repeated here.

## Risks you should know about

- **Jobright's terms** (updated July 2026) forbid automated reading, and its robots file disallows the list address Sobot calls. The paid account carries that risk each time the import runs.
- **OpenAI's terms** restrict automated use of the ChatGPT website (already in the README).
- **Workable blocks an address after requests for boards that do not exist.** During the research on 2026-12-08, test requests from this machine triggered that block; Workable answered "too many requests" for valid boards too, for well over 25 minutes. Followed Workable companies may show an error until it lifts. The feed never guesses board names for this reason.
- **A build into `dist/` goes live at once**: the extension in your own Chrome reloads itself. Since 2026-12-09 every finished, passing update is built into `dist/`; tests and half-done work are built into another folder (`SOBOT_OUT`).
- **A new permission can switch the extension off until you accept it.** The address check added `dns.google` on 2026-12-10; look at `chrome://extensions` if the new sidebar does not appear.
- **Gmail's own filter can block outgoing email** however good the address is. More email from one new sender makes this more likely.

## Job feed status

Phases 0 to 4 of the plan are built.

| Part | State |
|---|---|
| Reading Greenhouse, Lever (US and EU), Ashby, and known Workable boards | Built. One request at a time per site, without cookies, with a pace you choose (gentle by default) |
| Reading Rippling | Built. The list names a job once per place and has neither text nor date; a posting that could fit is read by itself for both. Forms there are filled, and you press Submit |
| Reading Teamtailor and Personio | Built. Both answer in XML, each company on its own host, with text, a date and a version tag. Teamtailor in pages of 100 without a count (a full page means one more, whole up to 500 postings); Personio the whole list at once, asked in English. You apply on the site yourself |
| Reading SmartRecruiters, Recruitee, Gem and Workday | Built. SmartRecruiters in pages of 100 (whole up to 500 postings, else the newest 100); Workday the newest 20 of a company's job site, for followed and linked companies only; Recruitee and Gem the whole list at once |
| One table of job systems (`src/shared/kinds.ts`) | Built. The manifest, the test stand-ins and every list in the code are checked against it |
| "Apply yourself" and "You press Submit" | Built. Sobot submits only on Greenhouse, Lever, Ashby and Workable; it fills SmartRecruiters, Rippling and BambooHR forms and leaves Submit to you; everything else is marked for you to apply on the site |
| How often | Followed and recently matching boards every 2 minutes, boards with a possible fit and known startups every 15, the rest daily, large boards every 14 days |
| First read is a baseline; closed after two misses | Built |
| Pauses after a refusal; no form opened on a paused site | Built. A bot check pauses the site 6 hours and is never worked around |
| One row per posting across Jobright, boards and pasted links | Built |
| Checks right before a form opens, and before Jobright's button is pressed | Built |
| Fit scores apart from reading: one at a time, 40 a day | Built |
| Boards learned from job links | Built |
| Public list of about 43,000 boards (nine systems; Workable and Workday are left out) | Built, **off** until switched on |
| Job boards card on the Companies page | Built |
| A record of every posting read | Built. One light row per listed posting, fitting or not; closed rows removed after 30 days; boards with more than 2,000 postings are skipped |
| All postings page | Built. Newest first, search, "Open only", "Fits my filters", "Save as a job"; reads the database in pages |
| Checking again after a filter change | Built. Each board is sifted again on its next read; boards with a kept posting that now fits are read first; jobs found this way are marked already open |
| Job sites move boards ahead | Built. A card that names a company makes its known board be read in the next round or two; a link to a board teaches the board |
| Public feeds of eight job sites | Built. Each off until switched on; read no more often than the site allows; a refusal pauses it a day |
| Reading job sites in your own tabs | Built for Built In, HiringCafe, Indeed, Glassdoor and LinkedIn job pages. Looks only; Chrome asks you per site. Compared with the real page for Built In only |
| Opening your saved searches by itself | Built. One background tab, 7:00 to 23:00, a pace and a daily limit per site; anything but the list stops the site for a day. Off everywhere; not tried on a real site |
| Sources page | Built. Per source: today, so far, how late, and the switches |

**Proven by:** 717 unit tests; `npm run sites` (56 checks against stand-in job sites: the feeds, the reader in a tab, the patrol, the Sources table); `npm run feed` (108 checks against stand-in boards, a few minutes); `npm run flow`, `ui`, `upgrade` and `jobright`; `npm run probe` against one real board of each system.

**Job sites, first real answers (2026-12-09, one request each, two for Hacker News):** all eight feeds answered and were read by Sobot's own code. Hacker News: 177 postings in December's thread, 28 of them (16 percent) with a link to the company's own board, the newest three hours old. We Work Remotely: 98 jobs, the newest under an hour old, and two jobs listed twice (Sobot counts them once). Remote First Jobs: 100 jobs, without a place. Remote OK: 100 jobs, the newest 29 hours old, as it says. Himalayas: 20 jobs a request out of 123,000, handed out from a copy up to two hours old. Working Nomads: 23 jobs. Jobicy: 20 to 50 a request. Remotive: 13 jobs in all, three days old. None of the seven job boards puts the employer's own apply link in its feed: for those, the company name is all Sobot has to find the board by.

**First real answers (2026-12-09, `npm run probe`):** one board each on Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee, Gem and Workday was asked once, without cookies, and read with the feed's own code. SmartRecruiters answers "no jobs" for a company it does not know; Recruitee and Gem answer "not found" and give no version tag; Rippling (asked the same day) names a job once per place it is open in (761 rows for 430 jobs on its own board), gives no text, no date and no version tag in the list, and both text and date with the single posting; a board that does not exist answers "not found". Teamtailor (asked the same day) answers with an RSS feed on the company's own host: title, text, date, place, the site's own word for remote, and a version tag; 100 postings an answer unless more are asked for, and no count. Personio answers with one XML list per company and keeps an answer for up to an hour; the text of a job comes only in the language asked for, so its own board had no text until English was asked for, and a board written in German has none in English. Both answer a company they do not know with a "not found" page. A small sample of the public lists, one request a board: 13 of 13 Teamtailor boards answered with their feed; 8 of 14 Personio boards answered with their list and 6 with "not found" (the company left, or switched its XML list off), so a good part of the Personio list falls away on the first read. None answered with a web page or sent the request on to another address. Workday answers a plain question without an account, and a company that closed its job site gets "permission denied" in Workday's own words, which Sobot counts against that company only. For the first three: Every posting had an id, a title, a link, a place and a date; the text came with the list on Lever and Ashby and with the single posting on Greenhouse. All three sites answer "unchanged" to a second request that carries the version tag of the first, so a board without news costs almost nothing. A Lever board that does not exist answers "not found"; an empty one answers with an empty list. The first lines of the three public lists read as expected. Workable was not asked.

**Job sites as pages, what is and is not checked against the real thing (2026-12-09):** Built In's public list of jobs was looked at once and its marks are the ones the reader uses. HiringCafe answered a program with a check for robots, which Sobot does not work around, so its page was not seen. Indeed, Glassdoor and LinkedIn were not asked at all: their pages are only worth comparing in a signed-in browser. For those four the reader works from the job links alone (their shape is long-standing) and from made-up pages in the unit tests; the dashboard marks them "not yet tried on the real site". To confirm one, save a list page from your own browser into `public/` (git-ignored) and run the reader over it.

**Not proven:** how hard the real sites throttle over hours, and Workable. Whether Indeed, Glassdoor or LinkedIn show their list at all in a background tab, and whether a list that fills in as you scroll shows more than its first screen there (the reader never scrolls). Chrome's own permission question, which a test cannot answer: the browser test loads a build that already has the permission. How the extension's own feed behaves over days in your Chrome is not measured. The stand-in tests run at the fast pace with one profile.

**Known holes:**

- Two spellings of one company ("Acme" and "Acme Technologies") are two openings.
- A board read that is already under way when a form opens on that site finishes its request.
- How much disk the kept postings take with the public list on is an estimate (150 to 250 MB, made when the list had about 14,000 boards; it has about 43,000 now), not a measurement.
- On a board known by its first page only (Workday, a SmartRecruiters board over 500 postings, a large board that is parked), a posting that was taken down stays "open" in All postings: nothing there is closed by not being listed.
- A Workday or SmartRecruiters company's name is taken from its address until a posting is read ("3m", not "3M").
- A Personio company that writes its jobs only in another language than English is read without their text: such a job is judged by its title and place alone.
- A Teamtailor or Personio company that moved its job site to its own address may answer the old one with a redirect, which Sobot cannot follow (it has no permission for that address): the board then counts as a failed read and is asked less and less often.
- On a Teamtailor board of more than 100 postings, a posting taken down from a later page is noticed only when the first page changes too: the "not changed" answer is about the first page.
- A Rippling board's list has no dates. On the first read of a board nobody follows, only dated postings are kept, so nothing is kept from it then; what is posted afterwards is found as new. A followed board keeps everything that fits.
- Remote First Jobs gives no place for a job, so a job there that is only for people in another country is kept unless its text says where people must live.
- A posting on Hacker News is read from its first line ("Company | Role | Place | REMOTE"). About a third of the comments do not follow that custom and are left out; a line that names several roles becomes one job with all of them in its title.
- The same opening found on a job site and later on the company's board is joined into one row only when company and title read the same.
- The reader takes a line of a card for its place when it holds a word such as "Remote" or "Hybrid". On a site without known marks, a company with such a word as its name is left out.
- A card's age ("3 hours ago") is the site's, not the employer's: the "how late" figure on the Sources page for a browsed site says how old the cards were when you looked, which depends on when you looked.
- The patrol counts a search that truly has no results as an unknown page and stops the site for a day: it cannot tell an empty list from a page it does not understand.
- A tab the patrol opened is not closed when Chrome itself is closed in the middle of a visit; if Chrome restores it at the next start, it stays open until you close it.
- A job site's card is matched to a board by the company's name with "Inc", "Co" and the like taken off. A company whose board goes by another name is not found, and a name shared by two companies moves both boards ahead; a name that fits more than three boards is ignored. How often real cards find a board is not measured yet: the Job boards card shows the day's numbers.

**Before relying on it:** export a backup, keep Autopilot off for the first days, and watch the Job boards card on the Companies page. See "Before the first run" in the plan.

## Next

The owner decided on 2026-12-09 to widen the feed: keep a record of every posting read, add more board types (SmartRecruiters, Recruitee, Workday as "apply yourself", and others), and use job sites and their feeds to learn which company just posted, so that company's own board is read at once. In order:

1. An applied ledger written before Submit is pressed. **Built** (unit tests and `flow`): Sobot presses only after the background wrote the press down; a deleted or re-queued job is never applied to again; the day's limit counts presses; autopilot applies to one job per company in 30 days (Settings).
2. A store of every posting read, an "All postings" page, and re-checking when the filters change. **Built** (unit tests, `feed`, `ui`, `upgrade`).
3. The first run against real boards, then the public list. `npm run probe` is built and its first run was clean. **Waiting for you:** export a backup, keep Autopilot off, and watch the Job boards card for a few days before switching the public list on.
4. One table of board types in the code, and requests that can page. **Built** (unit tests, `feed`).
5. New board types, one at a time. **Built:** SmartRecruiters, Recruitee, Gem, Workday (unit tests, `feed`, `probe`). Rippling too (unit tests, `feed`, `probe`; about 2,700 boards in the public list). Teamtailor and Personio too (unit tests, `feed`, `probe`; about 4,300 and 6,400 boards in the public list, most of them companies in Europe). **Not built:** BambooHR boards (the three boards asked on 2026-12-09 had no open jobs, so the shape of a job there was not seen; its public list is mostly small local employers). The Jobs page has a filter for the way a job is applied to (Sobot applies, You press Submit, Apply yourself), checked by `feed`.
6. Sightings: any source that shows a company's job makes that company's board due. **Built** for Jobright's cards and job pages (unit tests, `feed`, `upgrade`): a board known under the company's name is read in the next round or two, at most once in half an hour, a fifth of a round at most. **Not built yet:** keeping a card as an "apply yourself" job when no board is known (it comes with the first source that needs it, in step 7).
7. Official feeds of job sites. **Built** (unit tests, `sites`, `probe -- sites`): Hacker News "Who is hiring?", Himalayas, We Work Remotely, Working Nomads, Remote First Jobs, Jobicy, Remote OK, Remotive; each off until you switch it on in the *Job sites* card on the Sources page. A card of a company without a known board is kept as an "Apply yourself" job.
8. Reading job sites in your own tabs, each behind its own switch. **Built** (unit tests, `sites`): Built In, HiringCafe, Indeed, Glassdoor and LinkedIn job pages; the page script only looks, and a unit test reads the built script for anything that clicks, scrolls, types, fetches or changes the page. Switching a site on asks Chrome for that site. **Waiting for you:** a saved list page of each site but Built In, to compare the reader with.
9. Reading them by itself in a background tab. **Built** (unit tests, `sites`): saved searches per site, one tab at a time, 7:00 to 23:00, a pace and a daily limit per site, a stop of a day after anything but the list. Off everywhere. Not tried on a real site.
10. A Sources page that shows what each source brings. **Built** (unit tests, `sites`, `ui`).

## Under discussion

Raised by the owner on 2026-12-10. Nothing here is built or decided.

- **A page for startup jobs only.** Company first, not posting first: one row per startup with its stage, size, investors, open roles that fit, the people to write to, and what was already sent. Today the same facts sit on three pages (Jobs, Companies, People).
- **More sources of startups.** Lists of companies that say who is a startup (the YC list is in; investor portfolio pages and accelerator lists are not), and marketplaces where the company writes first, which Sobot can note but should not drive.
- **More than one sending mailbox.** See defect 12.
- **Emailing a startup that has no posting** on a board Sobot reads. Today outreach starts only after an application.
