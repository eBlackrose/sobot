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
- The sidebar on a form is `autofill/panel.ts`, in a closed shadow root. What it says about the job (`JobCard`: score, facts, technologies) is built in the background by `jobCard` in `src/shared/card.ts` and comes with `page.context`; the page script only draws it. A fill run reads and answers every question first (rows shown as "ready"), then fills. The bar moves a wide page over by its own width and gives the room back when folded; inside an embedded form it is a small box.
- `sites/` is the reader of job sites (Built In, HiringCafe, Indeed, Glassdoor, LinkedIn job pages). It reads the cards on the page and sends them to the background, and does nothing else: no click, scroll, focus, request or change to the page. Everything it knows about a site is a row in `src/shared/readers.ts`; a card is found by its job link first, the site's `data-` marks second, the card's lines of text last. It is not in the manifest: `background/readers.ts` registers it for a site only when the person switched that site on and Chrome granted it. A new site there gets made-up pages in `test/unit/readers.test.ts`, and `proven: false` until its marks were compared with the real page.
