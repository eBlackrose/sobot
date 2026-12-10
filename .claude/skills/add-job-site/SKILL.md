---
name: add-job-site
description: Add support for another application form or job board (an ATS such as Workable or SmartRecruiters). Use when asked to support a new site.
---

A site can have two parts, and each is added by itself: its **application form** (Sobot fills it) and its **public job board** (the feed reads it).

## Both

1. `src/shared/types.ts`: add the name to `AtsKind`, and to `BoardAts` when the feed will read its board. The compiler then asks for its row in `src/shared/kinds.ts`, the one table the other lists are made from.
2. `src/shared/ats.ts`: recognise its URLs in `parseAtsUrl` and build the form URL in `applyUrlFor`. Add URL cases to `test/unit/forms.test.ts`.
3. `static/manifest.json`: add only the hosts it needs. `test/unit/kinds.test.ts` fails until the manifest and the table agree.
4. Add the site to the README.

## The form

1. Open a live posting and look at the form: field types, upload control, custom dropdowns, number of pages, confirmation message.
2. `src/content/autofill/`: try the generic field scanner first. Add site code only for controls it cannot handle.
3. Add a posting to `test/browser/e2e.mjs`, run `npm run e2e -- <posting url>` and check each filled value. Never submit.
4. `auto` in the table stays `false` until a test has gone through the whole form to the confirmation on a stand-in (`flow`). Until then Sobot fills the form and the person submits.

If the site needs an account or shows a captcha, the bot stops there and asks the person.

## The board

1. Read the site's terms and robots file, and ask its public list by hand once. Note the address, what it answers for a board that does not exist, whether it gives a version tag, how it pages, and what dates it gives.
2. `src/shared/kinds.ts`: the `BOARDS` row with the hosts and a polite pace. A board that answers in XML gets `xml: true`; its parser then gets the text and reads it with `src/shared/xml.ts`.
3. `src/shared/boards.ts`: `listUrl` (and `detailUrl` when the list has no text) and a parser in `parseList`. Unit tests in `test/unit/boards.test.ts` with made-up answers in the real shape.
4. `test/browser/standins.mjs`: add the host to `BOARD_HOSTS` and answer it in `test/browser/feed.mjs`, so no test reaches the real site.
5. `scripts/probe.mjs`: add one real board to the default list and run `npm run probe` by hand.
6. Every request goes through `ask()` in `src/background/feed.ts`. No other `fetch` to the site.
