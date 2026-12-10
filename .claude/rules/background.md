---
paths:
  - "src/background/**"
---

# Service worker

- Chrome can stop the worker at any moment. Keep state in `chrome.storage` or IndexedDB, not in module variables. Use alarms for anything longer than a few seconds.
- All AI calls go through `chat()` in `llm.ts` with a JSON schema. Never call a provider directly from a feature.
- `askChatGpt` runs one request at a time, so keep the number of requests per job low.
- Email goes out only through `sendApproved()`, which holds the caps, gaps and hours.
- Record failures the person should know about with `logEvent`.
- Which jobs a person wants (title, remote, country) is decided by `misfit` in `src/shared/target.ts`, for every source.
- `settings.outreach` is the only switch for contact search, drafts, sending and follow-ups.
- A follow-up never goes out blind. `look()` in `inbox.ts` reads the inbox and `verdict()` in `src/shared/mail.ts` decides; both `draftFollowUps` and `sendOutreach` call them, and a failed read means nothing is sent. New cases go into `verdict()` with a unit test.
- Autopilot (`autopilot.ts`) only strings existing pieces together on a timer: a quiet Jobright import in its own background tab, then the queue. What it may queue is decided by `autoApply` in `src/shared/startup.ts`. It is off until the person turns it on, and `autopilotGaps` in `settings.ts` says what the profile needs first. Its timer covers Jobright and the queue; company boards are not its work.
- Company job boards are read by `feed.ts` on its own one-minute timer, autopilot on or off (`settings.feedOn` is the switch). Every request to a board site goes through `ask()`, which holds each site's pace and its pauses: no other `fetch` to a board host, and a site that refuses is left alone. What an answer means, which board is due and who a posting is for is decided in `src/shared/feed.ts`, with unit tests.
- A new job system is a row in `src/shared/kinds.ts`, never another list somewhere else. `auto` there says whether Sobot may press Submit on that system's forms; it is true only after a test went through the whole form. `leftToPerson` (`startup.ts`) is asked in `page.submitting`, so no other path can press on an unproven site.
- A list that comes in pages is read whole up to `FEED.pagesMax` pages; beyond that, and always where `firstPage` is set (Workday), only the first page is read and `diffPartial` applies: new postings are found, nothing is closed by not being listed. Half a list changes nothing.
- A refusal a system words itself (`ownDenial`: Workday's JSON 403 for a company that closed its job site) counts against that one board. A check for robots always pauses the whole site.
- What any job site shows goes through `noteSightings` in `sightings.ts`: a link that names a board teaches the board, a company name moves a known board ahead of its turn (`nudgeRow` in `src/shared/sightings.ts` decides, at most once in half an hour per board). It asks no site anything; the feed reads the board at its own pace, a fifth of a round at most (`planLane`). A board is never created from a name alone.
- The public feeds of job sites are a table in `src/shared/sites.ts` (address, how often, what the site asks, parser) and are read by `sites.ts` on the feed's timer, each only when `settings.sites` has it. A feed is never read more often than its row says, a refusal or a check for robots pauses it for a day, and nothing is retried inside a pause. A job kept from a feed has source `site`, the site's page as its only link and is never applied to by Sobot (`barred`): the sites ask that people apply through their link and that they are named as the source.
- Cards from the reader of job sites (`site.cards`) are taken by `readers.ts` only when Chrome's own address of the sending tab fits that reader and its switch is on; they are checked by `cleanCards`, counted once per profile through the `sightings` store, and then go the same way as a feed's cards (`takeItems`). The reader's page script is registered and unregistered by `syncReaders`, never listed in the manifest.
- Opening a job site by itself is `patrol.ts` and nothing else: one saved search, in one background tab, closed after the reader reported. What a visit means is decided in `src/shared/patrol.ts`: anything but the list (a wall, a check for robots, a page without jobs) stops that site for a day, said once; only time or the person's "Try again" ends a stop. It opens nothing outside 7:00 to 23:00, while a form is being filled, or while Jobright is being read, and never more often than the site's row in `readers.ts` says.
- A board row is written only through `putBoard`, `changeBoard` or with `withNames`: the name keys a company is found by are stored with it.
- Every posting a board lists is stored as a light row in `postings` (`keepSeen` in `feed.ts`), fitting or not. `Board.ids` stays the record of what is new or closed; the rows are for the All postings page and for checking again after a filter change. Each board carries the stamp of the filters it was last sifted under (`rulesKey`); a job found by sifting again is saved as already open, never as new.
- A fit score nobody asked for is given only by `scoreNext` in `feed.ts`: one job at a time, at most `feedScoresPerDay` a day, never while a form is being filled. Reading a board or following a company never scores by itself.
- Submit is pressed by Sobot only after `reserveSubmit` (`db.ts`) wrote the press to the applied ledger and allowed it; no answer means no press. What the ledger forbids is decided in `src/shared/ledger.ts`. A job becomes applied only through `patchJob`, which writes its ledger row. The day's limit counts ledger rows.
- A form stopped by a question only the profile may answer does not use up the job: `profileHolds` in `classify.ts` recognises it and `holdForProfile` pauses applying until the profile has the answer.
- Answer memory holds only what `reusableAnswer` in `classify.ts` allows: short facts. Knockout questions, long texts, "why us" questions and answers naming the company are neither saved nor read back.
- The background never opens a sign-in window by itself. Only a button the person presses does.
