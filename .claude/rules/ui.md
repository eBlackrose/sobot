---
paths:
  - "src/dashboard/**"
  - "src/popup/**"
  - "static/*.css"
---

# UI

- Use the colour variables and existing classes in `static/app.css` (`card`, `field`, `pill`, `notice`, `primary`, `ghost`). No inline colours and no UI library.
- Brand: sobsob.ai smile icon, purple gradient, Plus Jakarta Sans.
- Call the background through `useAction`, which handles the busy and error states. Show an error once, next to what caused it.
- A disabled button needs a visible reason. An empty list says what to do first.
- Menu buttons have `data-tab` attributes that the browser tests use. Keep them.
