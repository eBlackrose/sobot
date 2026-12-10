---
paths:
  - "src/dashboard/**"
  - "src/popup/**"
  - "static/*.css"
---

# UI

- Use the colour variables and existing classes in `static/app.css` (`card`, `field`, `pill`, `notice`, `primary`, `ghost`). No inline colours and no UI library.
- Brand: sobsob.ai smile inside a circle outline (drawn in `scripts/icons.mjs`, `npm run icons`), purple gradient. Text uses the system font (Segoe UI on Windows): the owner asked for a plain font on 2026-12-09. The look is dark unless the person picks "Light look" in the menu (`theme.ts`); every colour is a variable in `app.css`, defined once for each look.
- Call the background through `useAction`, which handles the busy and error states. Show an error once, next to what caused it.
- A disabled button needs a visible reason. An empty list says what to do first.
- Jobs page: the list is `Jobs.tsx`; a click opens the job in a window over it (`JobPanel.tsx`, inside `.modal-back`, which leaves the menu free). Which list a job is in, and whether its company is a startup, is decided in `src/shared/startup.ts`, not in the page.
- The top bar (`TopBar` in `main.tsx`) is on every page and holds the autopilot switch. Page-specific actions go in the page, not there.
- Company facts in the job panel are shown as text; the "Fix" button opens the boxes for correcting them. Logos come from `Logo.tsx`.
- Forms use the inputs in `Inputs.tsx` (`Pick`, `Tags`, `MonthYear`, `PickOrDate`). Anything with a known set of answers is a select; the lists, with the other wordings forms use, are in `src/shared/options.ts`. A value typed in an older version must stay selectable.
- Menu buttons have `data-tab` attributes that the browser tests use. Keep them.
