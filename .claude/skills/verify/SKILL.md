---
name: verify
description: Check that a Sobot change works. Use after changing code and before committing or saying something is done.
---

1. Run `npm run check` from PowerShell.
2. Run the browser test for what changed:

| Changed | Run |
| --- | --- |
| `src/dashboard`, `src/popup`, `static` | `npm run ui` |
| `llm.ts`, `ai.ts`, either `chatgpt.ts`, `jobtools.ts`, resume or salary code | `npm run gpt` |
| `src/content/autofill`, `plan.ts`, `classify.ts` | `npm run e2e` (fills live forms, never submits) |
| `jobright.ts` | `npm run jobright` (needs saved pages in `public/jobright pages`) |
| `feed.ts`, `discovery.ts`, `directory.ts`, `src/shared/feed.ts`, `boards.ts` | `npm run feed` (about 4 minutes: stand-in boards, no real site is asked) |
| `sites.ts`, `readers.ts`, `patrol.ts` and their `src/shared` halves, `src/content/sites`, `Sources.tsx` | `npm run sites` (about 5 minutes: stand-in job sites, no real site is asked; it loads a copy of the build that already has Chrome's permission for the stand-in of Built In) |
| `sightings.ts`, `src/shared/sightings.ts` | `npm run feed` and `npm run sites` |
| `db.ts` (a new store, index or upgrade step) | `npm run upgrade` (a database as versions 1, 2 and 5 left it is opened and compared) |
| `queue.ts`, `autopilot.ts`, `outreach.ts`, `contacts.ts`, `gmail.ts`, or anything that touches several steps | `npm run flow` (about 10 minutes: it waits between applications and emails as the real thing does) |

3. For a visual change, run `node test/browser/ui.mjs <path-prefix>` to save screenshots, and look at them.

`e2e` uses live postings, so its filled and blocked counts vary. `0 failed` is what matters.

`flow` answers the AI, the job list, the forms, the contact finder and Gmail itself. It proves the steps fit together, not that the real services answer the same way.

`feed` answers every board site and the public list itself, in the shapes the real sites use. It proves the feed's rules in the built extension, not what the real sites answer or how hard they throttle.

These tests use a stand-in ChatGPT page, so they do not prove that the real chatgpt.com, Gmail sending or a real submission works. Say so when reporting.
