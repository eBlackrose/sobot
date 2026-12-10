# Job scraper plan

Written 2026-12-08, revised 2026-12-09 after four reviewers read it. Later on 2026-12-09 the owner decided to widen the feed (every posting kept, more board types, job sites as a signal for which board to read); that order of work is under "Next" in [progress.md](progress.md) and replaces phases 5 to 9 below. Based on research into 14 groups of job platforms and similar services, each report re-checked by a second reader against the live sites, and on three independent plan designs. What is built today is in the table under [Phases](#phases) and in [progress.md](progress.md); everything else describes how it works once those phases are done.

## The short version

- **The job link comes first.** A job is worth something to Sobot when it has the company's own application link (Greenhouse, Lever, Ashby, Workable). That link says whether the form can be filled, whether two listings are the same job, when it was really posted and whether it is still open.
- **The fastest source is the company's own board, read directly.** No paid feed is faster: the best are 1 to 6 hours behind, and their "posted" dates are often their own import dates. Jobright is the exception: on 5 checked jobs it seemed to have a new Greenhouse job 2 to 23 minutes after it was published (a small sample). Sobot beats that on the boards it reads every 5 minutes. Jobright's dates are not to be trusted either: it showed jobs as "4 hours ago" that the employer had published 33 and 114 days earlier.
- **So the work is two things:** know as many startup boards as possible, and read each one often and cheaply.
- **Reading can be cheap.** Greenhouse, Lever and Ashby answer "has anything changed?" with an empty reply when nothing did. Greenhouse also has a list without descriptions that is about 50 times smaller.
- **Boards do not have to be found by hand.** A public-domain list (Stapply) names about 13,900 Greenhouse, Ashby and Lever boards. Roughly 1,100 to 1,800 of them have a remote US engineering job at any time.
- **Job sites stay out,** except as a way to learn about new boards. LinkedIn, Indeed, Glassdoor and ZipRecruiter forbid automated reading and block it; Sobot does not touch them.

## What "real-time" can mean here

Delay from "the company published it" to "Sobot has it", for one browser that stays polite (one request at a time per site). "Hot" boards are the ones you follow or that posted a job for you lately; "warm" boards have a posting that could fit.

| Boards in rotation | Pace | Hot boards | Warm boards |
|---|---|---|---|
| Only the companies you follow (tens) | gentle (the default) | about 3 minutes typical, 6 at worst | – |
| 300 | gentle or normal | about 3 minutes typical, 6 at worst | about 16 minutes typical, 31 at worst |
| 1,000 | gentle | about 5 to 7 minutes typical, 10 to 16 at worst | about 50 to 75 minutes typical, up to 2.5 hours |
| 1,000 | normal | 3 to 5 minutes typical, 7 to 10 at worst | 33 to 44 minutes typical, up to 90 |
| 2,000 | normal | 6 to 8 minutes typical, 13 to 17 at worst | 65 to 87 minutes typical, up to 3 hours |

With the public list on, expect 1,100 to 1,800 boards in rotation: between the 1,000 and 2,000 rows. Ashby adds up to 2 minutes because it caches each board for 60 to 120 seconds. Nothing runs while Chrome is closed.

**Boards with nothing for you yet** (cold) are read about once a day, and with the list on and gentle pace every 2 to 3 days. That matters: about 1 in 8 new matching jobs on Greenhouse, 1 in 5 on Ashby and 1 in 3 on Lever appear on a board that had no matching job before. Those are found late. The Job boards card should show how many kept jobs came from cold boards, so this share can be raised from a measured number.

These numbers come from the request budget, not from a measurement. The feed measures its real delay on every job and shows it on the card.

For comparison: Hiring.cafe reads each company 3 times a day, Fantastic.jobs is 1 to 3 hours behind, Simplify says hourly, TheirStack finds 47% of new jobs the same day, and Levels.fyi takes 1 to 3 days. Jobright appears to see truly new Greenhouse jobs within 2 to 23 minutes, which is the bar to match.

## What the research found

### Company job boards

| Site | How jobs are listed | Posted date | Cheap check | Sobot fills the form | Decision |
|---|---|---|---|---|---|
| Greenhouse | Public JSON, one call per board. A light list (no descriptions) with pay; one call per posting for the text | `first_published`: the only true first-published date | Yes, and the light list is about 50 times smaller | Yes | Read now |
| Ashby | Public JSON, one call, always with descriptions | `publishedAt` is "last published": a re-published job looks new | Yes. Cached 60 to 120 s | Yes | Read now |
| Lever | Public JSON, one call, always with descriptions. EU boards on a second host. Board names are case-sensitive | `createdAt`: creation, sometimes back-dated | Yes (saves bytes, not their server work). Asks for 1 s between requests | Yes | Read now |
| Workable | Public JSON per board | Day only | No | Yes | Only boards you follow or Sobot saw in a real link, at most every 30 minutes |
| SmartRecruiters, Rippling, BambooHR | Public JSON exists | Needs a second call (Rippling, BambooHR) | SmartRecruiters only | Forms unproven end to end | Later, one at a time |
| Gem, Dover, Deel | Public JSON (Gem) | Yes (Gem) | – | No | Later; Gem first |
| Workday, iCIMS and other enterprise systems | Often listable | Weak | – | No: account, emailed code, captcha | Not used. Almost no startup under 500 people uses them |

Things that matter for the build:

- **Workable punishes wrong board names.** After a handful of requests for boards that do not exist it refuses everything from that address, also valid boards, and its "retry after" answer says 0 while the block lasts. Board names are never guessed, and a Workable board that answers "not found" is dropped at once.
- **Greenhouse job pages often forward to the company's own site** (8 of 19 sampled). The address that stays on Greenhouse is `job-boards.greenhouse.io/embed/job_app?for=<board>&token=<id>`. Whether Sobot's form filler works on that page is not tested yet. Until it is, a Greenhouse posting whose own address is off greenhouse.io keeps that address as its apply link, so it shows as "cannot fill" and autopilot leaves it alone (built). The 8 of 19 come from large tech boards; the share on startup boards is not measured.
- **Some Ashby employers switch the public feed off** while their board still shows jobs, and some switch the hosted pages off so the feed's apply link is dead.
- **Ashby's remote flag is empty on many clearly remote jobs,** and its `isRemote` is also true for hybrid jobs. The location text has to be read too.
- **A few middleman boards repost other employers' jobs in bulk.** One Lever board holds 3,291 jobs, all dated in the last week, and supplies 80% of the "new" remote engineering jobs on Lever. They need a block list and a size limit.
- **No site publishes a directory of its boards,** and none has a way to be told about new jobs. Polling is the only way.

### Where boards come from

| Source | Use | Notes |
|---|---|---|
| Companies you follow | Read closely, always | As today |
| Links in jobs Sobot sees (Jobright, a pasted link, a form you open) | Every link that names a board adds that board (built) | The only way to learn boards opened after the list was made; costs nothing. How many Jobright links name a board is not known yet: the one saved sample is a redirect |
| Stapply public list | About 7,348 Greenhouse, 4,171 Ashby, 2,369 Lever boards with company names | Public domain (CC0). A mid-November harvest: misses the newest startups and new Lever boards |
| Hacker News "Who is hiring" | 26 to 28 fillable board links in the December thread, only 2 of them not already in the public list | Small, startup-heavy, public API. About 2 new boards a month |
| YC company list (yc-oss) | Team size, batch and stage for 6,413 companies | No licence file, so read at run time only. Matching by name was wrong in 2 of 7 checks: needs the website to match too |
| VC job boards (a16z, Khosla on Getro) | New startup jobs with direct links | Their terms forbid automated collection. Not used unless you decide otherwise |
| Remote job boards (Remote OK, We Work Remotely, Himalayas and others) | Not used | Apply links are locked, dates are import dates, API users get jobs 3 to 48 hours late |
| Paid feeds (TheirStack, Fantastic.jobs, Jobo) | Not used | Slower than a direct read; the free list does the discovery |
| LinkedIn, Indeed, Glassdoor, ZipRecruiter, Levels.fyi | Never | Terms forbid it and they block it; LinkedIn restricts accounts that use such extensions |

### Lessons from similar services

- **Hiring.cafe** (crawls company career pages, uses a model to turn each posting into fields): its users filter on workplace type, pay, years of experience, company size and "posted within". Its AI fields are wrong about one time in seven for seniority, and its date filter is on fetch date, not posting date.
- **career-ops** (open source, 87,000 stars): reads boards through the same public endpoints, keeps a checked-in list of 50,000 boards, never submits by itself. Its notes on limits: be gentlest with Ashby and Greenhouse, and a throttled sweep "loses live boards rather than failing loudly".
- **AIHawk** (open source): about one posting in six in its library had already closed, and closing did not depend on age. A check that the posting is still open is needed before applying; age is a priority signal, not proof that a job is real.
- **Auto-apply services** (LazyApply, JobCopilot, Sonara, Massive and others): the complaints are the same everywhere, in this order: wrong location, irrelevant role, closed postings shown as new, the same job again, wrong answers. The high-volume ones have the worst reviews. Several moved to "you pick, it sends" in 2025–2026.
- **Form sites defend themselves:** Greenhouse and Ashby can limit applications per candidate and block re-applying after a rejection; Lever can block repeat applications. Fewer, right applications matter more than more.

### Things found in Sobot's own code

- A new board gets every old posting scored, one AI request each, before the page answers.
- All boards are read one after another every 30 minutes with full descriptions, the person's cookies, no time limit, no retry rule and no memory of where the round stopped.
- Nothing notices a closed posting.
- Two different links for one posting can become two rows. A link whose job id sits in the query (`?gh_jid=77`) collapses with its neighbours into one row.
- Lever and Ashby jobs carry the board's short name as the company name.
- A Greenhouse job located "United States" is dropped as not remote without a trace.
- Jobright's apply link can be a redirect (`easyapply.jobs`; the one saved sample is), and then the job counts as "cannot fill" and autopilot never queues it. How often is not measured.
- **Jobright's terms forbid automated reading** (updated July 2026), and its robots file disallows the list address Sobot calls. The paid account is exposed to that risk today.

## Design

### 1. Roles

- **Job feed:** company boards only (Greenhouse, Ashby, Lever, and Workable for known boards).
- **Board discovery:** followed companies, links Sobot sees, the Stapply list, later Hacker News.
- **Company facts:** Jobright (for companies it showed), what you type in, later the YC list.
- **Jobright:** stays as it is for now, as a second source and a way to learn boards. It stays the faster source for boards outside the hot group until the feed's measured delay there is lower.

### 2. The feed

One alarm every minute. Each site has its own lane with one request in flight, a minimum gap between requests, and state saved after every request, because Chrome can stop the background at any moment.

- **Pace** (gap between requests to one site): gentle, the default, is Greenhouse 3 s, Lever 3 s, Ashby 5 s, Workable 20 s. Normal is 2 / 2 / 3 / 10 s. Fast is 1.2 / 1.2 / 2 / 10 s. Lever never goes under 1.1 s. These are polite starting numbers, not published limits; raise the pace only after a week without a refusal.
- **One check:** a request without cookies, with a 15 second limit, saying "only if changed since" when a marker from the last read is stored. Greenhouse is read through its light list; the full text is fetched only for a new posting whose title and place pass.
- **How often:**

| Group | Which boards | Target |
|---|---|---|
| Hot | You follow it, or it posted a job that passed your rules in the last 14 days | every 5 minutes (Workable 30) |
| Warm | It has a posting whose title fits and whose place is not ruled out, or had a match in the last 90 days | every 30 minutes |
| Cold | Alive, nothing for you | once a day |
| Parked | More postings than your startup size limit, and you do not follow it | every 14 days, nothing saved |
| New | Never read | read once, slowly, then sorted into a group |
| Off | Gone, or you stopped it | not read |

  When a lane is full the boards are simply served late, hot ones first. First reads of never-read boards take at most half a lane.
- **First read of a board is a baseline.** Everything already listed is recorded, and only postings up to 14 days old that pass your rules are kept, marked as "already open when found". Nothing from a first read counts as new.
- **New** means an id that was not in the last successful read. A changed marker alone means nothing (Greenhouse's changes on edits).
- **Closed** means missing from two successful reads in a row. A failed, refused or timed-out read never closes anything. A closed job that was still new or queued moves to skipped with the note "The company took this posting down", and comes back if the posting returns.
- **Refusals:** a 429 or 503 pauses that whole site for 15 minutes, doubling up to 6 hours (Workable starts at 60 minutes). A 403, a bot check or a page where data was expected pauses it 6 hours at once. While a site is paused, Sobot also opens no application form on it: the refusal came to your address, and the forms are on the same site. The site's own "retry after" only makes the pause longer. A bot check is told to you once and is never worked around. A board that answers "not found" is retried once a day later and then switched off (Workable: at once).
- **After sleep** everything is overdue and is worked through at the normal pace, most important first. No burst.

### 3. One row per posting

- Every posting has one key: site, board and posting id, taken from any shape of link, plus a list of every other key it was seen under (the id alone, the old link key). A lookup checks all of them before a row is created.
- A link with the id in its query keeps the id. A Workable short link has no board name. Tracking parts of a link are ignored.
- A second key made of profile, company name without legal endings, and title ("Sr." = "Senior") finds the same opening under another link, when one side has no proper key.
- Two different ids on one board are never merged: the US copy must not be hidden by the Canada copy. Autopilot will not queue a job whose twin (same company and title) is already queued, applied, waiting for you or answered.
- When the board's own row meets a Jobright row of the same job, the board's link, form site and date replace the Jobright ones while the job is still new. A job past "new" only gains keys.

### 4. Dates

Each job keeps the employer's date with its kind (first published, last published, created, day only, or a job site's date), and separately the time Sobot first saw it. Lists sort by the employer's date when it can be trusted and by Sobot's own time otherwise. The delay "posted to seen" is measured only on Greenhouse and Lever jobs found after the baseline.

### 5. Which jobs are kept

- The same rules as today (`misfit`: title, remote, country), run on the list first and again once the full text is there.
- Location is the main place joined with all secondary ones, so the place rules read every part.
- **Size from the board itself:** a board with more open postings than your startup size limit is parked unless you follow it. This is the cheap way to keep large companies out of a list that is not startup-only.
- **Reposting boards** on a block list are parked.
- Postings left out although the title fits are counted by reason, and the last 200 are kept so you can see what the filter is doing.

### 6. Scoring and applying

- The feed never calls the AI while reading. A separate step scores one job at a time, newest first, only when no application is in progress, at most 40 a day, at most 3 tries per job.
- First the jobs that would be queued automatically once scored, then the other passing jobs up to 7 days old.
- **A job from a public-list company is never applied to automatically while the company's size is unknown,** unless you allow it for boards with at most N open jobs (setting, 0 by default). Jobs at companies you follow behave as today.
- Applying order: newest first among jobs at or above your minimum fit.
- **Right before a form is opened** (built): a closed posting is never opened; if the board's last good read is older than 30 minutes it is read once more, and a posting that read does not list is not opened; no form opens on a site that is paused; a job whose twin (same company and title) is already applied or being applied to goes back to new. Jobright's auto-apply button is checked the same way, once when the plan is made and again right before each press.
- The feed does not read a site while a form is open on it.

### 7. What you see

- **Companies page, "Job boards" card:** how many boards are read at which pace, each site's state (fine / paused until, and why), the measured minutes from posted to seen, today's counts (new postings, kept, left out by reason, closed), jobs waiting for a score, and the switch for the public list.
- **Left out lately:** the near misses, each with its reason and a link.
- **Jobs page:** sort by newest; each job shows when it was posted, when Sobot found it, and when it closed.

### 8. Storage

One new store, `boards`, shared by all profiles (it holds only public board data and what was seen on it). Jobs stay per profile. Jobs gain an index on the opening key and one on the list of keys. Existing rows are not rewritten except for the opening key. Rejected postings are not stored as rows.

## Phases

| # | What | Status |
|---|---|---|
| 0 | Board reading moved into pure, tested functions | built, tests pass |
| 1 | The feed for followed companies: minute alarm, lanes, cheap checks, pauses, baseline, scoring taken out of the read | built, tests pass |
| 2 | One row per posting, honest dates, closed postings, boards learned from links, guards for boards you do not follow, checks right before a form opens | built, tests pass |
| 3 | The Job boards card, newest-first sorting, posted / found / closed times | built, tests pass |
| 4 | The public board list behind a switch (off by default); large and reposting boards parked; no automatic applying on unknown size | built, tests pass, not switched on |
| 5 | Company facts for list companies (YC list with a website match), so the feed can apply by itself to real startups | later |
| 6 | Quality passes, each small: the Greenhouse embed link once the form filler is proven on it; state and time-zone limits; pay as structured fields; pruning old never-applied jobs; a count of kept jobs from cold boards | later |
| 7 | An "applied" ledger written before Submit is pressed, so a deleted or re-queued job can never be applied to twice, and a pressed Submit counts toward the daily limit. Should come before the public list is switched on | later |
| 8 | More sites, one at a time with the add-job-site skill: Rippling, SmartRecruiters (decide the robots question first), BambooHR, Gem | later |
| 9 | Hacker News hiring thread as a board source | later |

"Built, tests pass" means unit tests and browser tests against made-up boards. Nothing has run against the real sites from your browser yet.

## Before the first run, how to stop, how to go back

1. **Before you build or load this version in the Chrome you really use:** switch Autopilot off, press *Export all data* (under Backup) and keep the file outside the project folder. `npm run dev` and `npm run build` reload your extension by themselves, so take the backup first.
2. The first load changes the database once (version 2 to 3). It only adds. The old version of Sobot cannot open the database afterwards.
3. The feed is on from the first load and reads the companies you follow every 5 minutes, also when Autopilot is off. To stop everything: the main switch on the Job boards card. To stop the public list: its own switch (boards from it are no longer read; jobs already saved stay). To stop one board: *Stop reading*.
4. To go back to the old version: delete the `sobot` database in the extension's DevTools (Application, IndexedDB), load the old build, press *Import backup*, and type the API keys again (the backup has no keys).
5. Watch the Job boards card for the first days: each site should say "fine", and the measured delay should appear after a few new jobs.

## Decisions that are yours

| Decision | My recommendation |
|---|---|
| Switch on the public board list? It means about 13,900 one-time reads (about 19 hours of Chrome open and awake at gentle pace, about 12 at normal; on a computer used 8 hours a day, 2 to 3 days; about 250 MB) and steady polling from your home connection | Yes, after a few clean days on your followed companies, at gentle pace, and after phase 7 |
| Pace | Gentle; normal after 7 days without a refusal on a site |
| Apply automatically to list companies whose size is unknown | Off at first. If on: only boards with at most 10 open jobs |
| Daily application limit while the list is on (40 today) | 20, spread over the day |
| At most one automatic application per company per 30 days | Yes (not built yet) |
| Jobright: its terms forbid automated reading | Keep it for now, run it less often once the feed covers your startups |
| Resolve Jobright's redirect links to the real form (it registers a click on Jobright for each) | Not yet; first count how many Jobright jobs lack a direct link |
| YC list at run time (no licence file) | Yes, once a day, never stored in the repo |
| "Software Engineer, Infrastructure / Platform / Data" titles: the current title rule drops them | Decide after a week of looking at the left-out list |
| VC job boards (their terms forbid automated collection) | No |

## Left out, and why

- **Paid feeds:** slower than a direct read, and the free list does the discovery.
- **A server, a GitHub Action or a bundled board file:** another thing to deploy; the browser's own first read gives the same grouping.
- **Workable boards from the public list:** the only hard limit evidence found is Workable's block after wrong names; only known boards are read.
- **Lighter list calls for Lever and Ashby:** they save bytes, not the sites' work, and need a second parser each.
- **Time-of-day pacing and posting-rate maths:** a 1.5 to 2 times gain that makes quiet startup boards slower. A later one-line factor.
- **A model or keyword pre-score:** the budgeted single scoring call is enough at 20 to 60 jobs a day.
- **Enterprise systems, remote job boards, LinkedIn and Indeed:** see the tables above.

## Risks

| Risk | What guards against it |
|---|---|
| A flood of AI requests (first read of many boards, a restored backup, a board reset) | A first read is always a baseline; scoring is a separate, budgeted step; a failed score is tried 3 times at most |
| Too many requests to one site | One function makes every board request; its gap and pause live in storage, shared by every caller; one round at a time |
| A second application to the same job | Every key is checked before a row is created; the opening key joins rows from different sources; the feed never changes a job that is past "queued"; the twin check when queueing and again when a form opens; Jobright's button is checked right before each press. Still open until phase 7: a job you delete by hand, or a "Needs you" job you set back to queued |
| Automatic applications to large companies from the list | Large boards are parked; unknown size never queues a list job unless you allow it |
| The request volume is untested from a home connection | Gentle pace and followed companies first; the list is its own switch; pauses are automatic and shown |
| The upgrade runs on real history with no server copy | One additive database step; no old step edited; see "Before the first run" |
| Reading costs applications (a site that sees many reads from your address may also distrust your forms) | No form opens on a paused site; no reads of a site while a form is open there |
| A posting closes between the last read and the form | A read within 30 minutes is required, or one fresh read, before the form opens |
| The public list is a snapshot and Stapply may change its terms | Boards already stored keep working; learned boards cover new companies |

## Quality targets

| Target | How it is measured |
|---|---|
| Followed and hot boards: typical delay from posted to seen under 10 minutes | Posted time from the site and found time are both on the job |
| At least 98% of jobs shown as new are still open; no form started on a closed posting | The closed stamp from each board read |
| No double application; under 2% of stored jobs share an opening with another row | Created against merged counts, the opening index |
| Board jobs whose apply link opens a form Sobot fills | Measured; Greenhouse postings that live on the company's site and Ashby boards with hosted pages off are counted apart |
| Under 5% of fetched postings reach the AI | Fresh, kept and scored counters in the card |
| No site paused for a refusal in a normal week | Clean days per site in the card |

## Credits

Board names come from the Stapply `ats-scrapers` dataset (code MIT, data CC0 1.0; some rows trace back to the `latmay/ats-career-page-urls` list, CC BY 4.0). They are downloaded at run time and not stored in this repository.
