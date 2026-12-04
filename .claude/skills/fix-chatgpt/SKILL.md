---
name: fix-chatgpt
description: Diagnose and repair the ChatGPT browser-tab engine. Use when ChatGPT requests time out, cannot type or send, or the reply is not picked up.
---

How a request runs: `background/llm.ts` builds the prompt, `background/chatgpt.ts` opens a fresh chat and polls, and `content/chatgpt.ts` reads the page, types and presses Send.

The reply is found in two ways: by ChatGPT's element names (`SEL`), and as whatever the page shows after `PROMPT_END`, the last line of every prompt. A JSON object that parses and stops changing is the finished answer.

1. Read the exact error in the dashboard or Activity log:
   - **could not type**: `SEL.composer` or `typePrompt`
   - **could not be sent**: `SEL.send` or `submitPrompt`
   - **never started answering**, with an answer visible: the reply is outside `<main>`, or the prompt end is missing from the page
   - **not in the expected format**: the prompt or schema in `ai.ts`
2. The test browser cannot open the real chatgpt.com (human check), and we do not work around that. Ask for a screenshot, or for the outer HTML of the element copied from DevTools.
3. Reproduce the new markup in `test/browser/gpt.mjs` or `test/unit/chatgpt.test.ts` first, then fix it.
4. Run `npm run gpt`, then ask for a try on the real page.

If old behaviour survives a fix, check that the extension reloaded: `chrome://extensions`, reload button.
