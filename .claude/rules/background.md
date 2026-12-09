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
- Autopilot (`autopilot.ts`) only strings existing pieces together on a timer: a quiet Jobright import in its own background tab, then the queue. What it may queue is decided by `autoApply` in `src/shared/startup.ts`. It is off until the person turns it on, and `autopilotGaps` in `settings.ts` says what the profile needs first. One timer covers every job source.
- A form stopped by a question only the profile may answer does not use up the job: `profileHolds` in `classify.ts` recognises it and `holdForProfile` pauses applying until the profile has the answer.
- Answer memory holds only what `reusableAnswer` in `classify.ts` allows: short facts. Knockout questions, long texts, "why us" questions and answers naming the company are neither saved nor read back.
- The background never opens a sign-in window by itself. Only a button the person presses does.
