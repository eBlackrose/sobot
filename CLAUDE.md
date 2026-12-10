# Sobot

Chrome MV3 extension that finds jobs, writes a resume per job, fills and submits applications, and tracks interviews and outreach. One developer, long-lived project, **public repo**. No server: all data stays in the browser.

## Commands

- `npm run check`: typecheck, unit tests, build. Run before every commit.
- `npm run dev`: rebuild on change. The extension loaded from `dist/` reloads itself.
- `npm run ui | gpt | e2e | jobright | flow | feed | sites | upgrade`: browser tests. The `verify` skill says which one to run.
- `npm run probe`: asks one real board per site and says whether the answer still has the expected shape; `npm run probe -- sites` does it for the job-site feeds. By hand only, never part of a test.
- On Windows, run vitest from PowerShell. Git Bash changes the drive-letter case and vitest fails with "reading 'config'".

## Layout

- `src/background/`: service worker. `index.ts` is the message router; all AI, network and queue work lives here.
- `src/content/`: scripts inside web pages (`autofill/` for application forms, `chatgpt.ts`, `jobright.ts`, `sites/` for the reader of job sites, which only looks).
- `src/dashboard/`, `src/popup/`: React UI.
- `src/shared/`: types, storage and pure logic used by the rest. Must not import from the other folders. `kinds.ts` is the one table of job systems (names, form hosts, which forms Sobot may submit, how each board is asked); other files derive their lists from it.
- `static/`: copied to `dist/` as is (manifest, CSS, icons).
- `test/unit/`: vitest, one file per topic. `test/browser/`: Playwright scripts that load the built extension.

Message types are in `src/shared/messages.ts`. Adding one means adding a case in the router.

## Rules that must not break

- **Nothing personal or secret in the repo**: no real names, emails, resumes, keys, tokens or saved pages. Tests use made-up people (Ada, Grace) and `example.com`. Personal samples go in `public/`, which is git-ignored.
- **Never invent facts about the applicant.** AI resume output goes through `guardResume`. Knockout questions (work authorization, sponsorship, salary) are answered only from the profile.
- **Never apply twice.** After a submit without a confirmation the job goes to review and is not retried.
- **Never bypass captchas or bot checks.** Pause, notify the person, move on to the next job.
- **Tests never submit a real application or send a real email.**
- **Every row belongs to a profile.** Read and write with a `profileId`, and build ids with `scopedId`.
- **The reader of job sites only looks.** `src/content/sites` never clicks, scrolls, types, fetches or changes a page; `test/unit/readerScript.test.ts` checks the built script.

## Working style

- Keep it simple: plain functions, few dependencies, no new layer until two places need it.
- Put decisions in pure functions in `src/shared/` and unit test them. Keep page and Chrome calls thin.
- Long work runs in the background and saves its own result, because the dashboard may be closed by then.
- Text in the UI is plain English for people who are not developers. Errors say what to do next.
- A bug fix comes with a test that fails without it.
- Commits: see the `commit` skill. No AI attribution lines.
