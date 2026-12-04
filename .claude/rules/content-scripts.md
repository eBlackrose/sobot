---
paths:
  - "src/content/**"
---

# Content scripts

- These run inside pages we do not control. Keep all selectors for a site together at the top of its file.
- Prefer labels, roles and `data-*` attributes to generated class names. Always have a fallback that does not depend on the site's markup.
- Set values through `autofill/setters.ts` so React and similar frameworks notice the change, then read the value back.
- Timers are slowed down in background tabs. Let the background script drive any waiting.
- Reply to messages only when `sender.id` is our own extension.
- Never click a submit or apply button outside the apply flow.
