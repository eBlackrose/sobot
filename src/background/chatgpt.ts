import { logEvent } from '../shared/db';
import { finishedAnswer, type GptMsg, type GptState } from '../shared/gpt';
import type { Settings } from '../shared/types';

/**
 * Uses the ChatGPT website, signed in with the user's own subscription, as the
 * AI engine: one pinned background tab, one fresh chat per request, one request
 * at a time.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TAB_KEY = 'gptTab';
const LOAD_TIMEOUT = 60_000;
const REPLY_TIMEOUT = 8 * 60_000;
/** No visible progress for this long in a background tab: bring the tab to the front. */
const STALL_MS = 25_000;
const GAP_MS = 2500;

export class ChatGptError extends Error {}

const tell = <T>(tabId: number, msg: GptMsg) => chrome.tabs.sendMessage(tabId, msg).then((r) => r as T, () => undefined);

function chatUrl(s: Settings) {
  const u = new URL('https://chatgpt.com/');
  if (s.chatgptTemporary) u.searchParams.set('temporary-chat', 'true');
  if (s.chatgptModel.trim()) u.searchParams.set('model', s.chatgptModel.trim());
  return u.toString();
}

/** Open a fresh chat in the dedicated tab (creating the tab if needed). */
async function freshChat(s: Settings): Promise<number> {
  const stored = (await chrome.storage.session.get(TAB_KEY))[TAB_KEY] as number | undefined;
  const existing = stored !== undefined ? await chrome.tabs.get(stored).catch(() => undefined) : undefined;
  let id = existing?.id;
  if (id !== undefined) await chrome.tabs.update(id, { url: chatUrl(s) });
  else {
    id = (await chrome.tabs.create({ url: chatUrl(s), active: false, pinned: true })).id!;
    await chrome.storage.session.set({ [TAB_KEY]: id });
  }
  await chrome.tabs.update(id, { autoDiscardable: false }).catch(() => {});
  return id;
}

/** Bring the ChatGPT tab to the front; returns a function that puts the previous tab back. */
async function toFront(tabId: number): Promise<() => Promise<void>> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.active) return async () => {};
  const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  return async () => {
    if (prev?.id !== undefined) await chrome.tabs.update(prev.id, { active: true }).catch(() => {});
  };
}

/** What the engine is doing right now, for the pages that wait on it. */
const step = (text: string) => chrome.storage.session.set({ gptStep: text });

async function ask(prompt: string, s: Settings): Promise<string> {
  await step('Opening a new ChatGPT chat');
  const tabId = await freshChat(s);
  let restore = async () => {};
  let surfaced = false;
  const surface = async () => {
    const back = await toFront(tabId);
    if (!surfaced) restore = back; // the tab to return to is the one the user was on first
    surfaced = true;
  };
  let keepInFront = false;
  try {
    // 1. Wait for the new chat page.
    const t0 = Date.now();
    await sleep(800);
    for (;;) {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (!tab) throw new ChatGptError('The ChatGPT tab was closed.');
      const st = tab.status === 'complete' ? await tell<GptState>(tabId, { type: 'gpt.state' }) : undefined;
      if (st?.login) {
        keepInFront = true;
        await surface();
        throw new ChatGptError('ChatGPT is signed out. Sign in on the ChatGPT tab, then try again.');
      }
      if (st?.ready && st.count === 0) break;
      const waited = Date.now() - t0;
      if (waited > LOAD_TIMEOUT) {
        keepInFront = true;
        await surface();
        throw new ChatGptError('ChatGPT did not load. Look at the ChatGPT tab: it may want a sign-in or a "verify you are human" check.');
      }
      if (waited > 20_000) await surface(); // some checks only finish in a visible tab
      await sleep(1000);
    }
    await sleep(700);

    // 2. Type and send.
    await step('Sending the question to ChatGPT');
    const want = prompt.replace(/\s+/g, '').length;
    let typed = (await tell<number>(tabId, { type: 'gpt.type', text: prompt })) ?? 0;
    if (typed < want * 0.9) {
      await surface();
      await sleep(500);
      typed = (await tell<number>(tabId, { type: 'gpt.type', text: prompt })) ?? 0;
    }
    if (typed < want * 0.9) throw new ChatGptError('Could not type into the ChatGPT message box. The page layout may have changed.');
    // Press Send and check that the message really left the box; if not, try the other way of sending.
    const left = (st?: GptState) => !!st && (st.users > 0 || st.count > 0 || st.generating || st.draft < want * 0.5);
    let sent = false;
    for (let round = 0; round < 4 && !sent; round++) {
      const how = round === 0 ? undefined : round % 2 ? 'enter' : 'button';
      if (round === 2) await surface(); // some pages only accept input in a visible tab
      let pressed = false;
      for (let i = 0; i < 12 && !pressed; i++) {
        await sleep(500);
        pressed = !!(await tell<boolean>(tabId, { type: 'gpt.submit', how }));
      }
      for (let i = 0; i < 8 && !sent; i++) {
        await sleep(500);
        sent = left(await tell<GptState>(tabId, { type: 'gpt.state' }));
      }
    }
    if (!sent) {
      keepInFront = true;
      await surface();
      throw new ChatGptError('The question was typed into ChatGPT but could not be sent. Look at the ChatGPT tab: if pressing Send by hand works there, tell the developer the Send button changed.');
    }

    // 3. Wait until the reply stops changing.
    const t1 = Date.now();
    await step('ChatGPT is writing the answer');
    let last = '';
    let stable = 0;
    let misses = 0;
    let progressAt = Date.now();
    let seen: GptState | undefined;
    let answer = '';
    let answerStable = 0;
    for (;;) {
      await sleep(1000);
      const st = await tell<GptState>(tabId, { type: 'gpt.state' });
      if (!st) {
        if (++misses > 15) throw new ChatGptError('Lost contact with the ChatGPT tab.');
        continue;
      }
      misses = 0;
      seen = st;
      // A complete JSON object that stopped changing is the answer, whatever the buttons on the page say.
      const now = finishedAnswer(st);
      answerStable = now && now === answer ? answerStable + 1 : 0;
      answer = now;
      if (answerStable >= 2) return answer;

      const sig = `${st.generating}|${st.count}|${st.text.length}|${st.after.length}`;
      if (sig !== last) {
        last = sig;
        stable = 0;
        progressAt = Date.now();
      } else stable++;
      // Finished, but not in the format asked for: hand it back so the caller can ask again.
      if (st.count > 0 && st.text && (!st.generating || st.done) && stable >= 6) return st.text;
      if (st.error && !st.generating && !st.text && stable >= 10) {
        keepInFront = true;
        await surface();
        throw new ChatGptError(`ChatGPT showed an error: ${st.error}`);
      }
      if (Date.now() - progressAt > STALL_MS) {
        await surface();
        progressAt = Date.now();
      }
      if (Date.now() - t1 > REPLY_TIMEOUT) {
        keepInFront = true;
        await surface();
        const why = !seen || (seen.count === 0 && !seen.generating)
          ? 'ChatGPT never started answering'
          : seen.count === 0 || !seen.text
            ? 'ChatGPT was still thinking and had written nothing'
            : 'ChatGPT was still writing its answer';
        throw new ChatGptError(`${why} after ${REPLY_TIMEOUT / 60_000} minutes. Look at the ChatGPT tab. (details: sent ${seen?.users ?? '?'}, replies ${seen?.count ?? '?'}, writing ${seen?.generating ?? '?'}, finished ${seen?.done ?? '?'}, length ${seen?.text.length ?? 0}/${seen?.after.length ?? 0})`);
      }
    }
  } finally {
    if (!keepInFront) await restore();
  }
}

let chain: Promise<unknown> = Promise.resolve();

/** Ask ChatGPT one question. Requests queue up and run one at a time. */
export function askChatGpt(prompt: string, s: Settings): Promise<string> {
  const run = chain.then(async () => {
    try {
      return await ask(prompt, s);
    } catch (e) {
      await logEvent('warn', `ChatGPT: ${(e as Error).message}`);
      throw e;
    } finally {
      await sleep(GAP_MS);
    }
  });
  chain = run.catch(() => {});
  return run;
}
