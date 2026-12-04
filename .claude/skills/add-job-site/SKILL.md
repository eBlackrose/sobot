---
name: add-job-site
description: Add support for another application form or job board (an ATS such as Workable or SmartRecruiters). Use when asked to support a new site.
---

1. Open a live posting and look at the form: field types, upload control, custom dropdowns, number of pages, confirmation message.
2. `src/shared/ats.ts`: recognise its URLs in `parseAtsUrl` and build the form URL in `applyUrlFor`.
3. `src/background/discovery.ts`: if it has a public jobs API, list postings and fetch a description.
4. `static/manifest.json`: add only the host it needs.
5. `src/content/autofill/`: try the generic field scanner first. Add site code only for controls it cannot handle.
6. Add URL cases to `test/unit/forms.test.ts` and a posting to `test/browser/e2e.mjs`.
7. Run `npm run e2e -- <posting url>` and check each filled value. Never submit.
8. Add the site to the README.

If the site needs an account or shows a captcha, the bot stops there and asks the person.
