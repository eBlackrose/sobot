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
