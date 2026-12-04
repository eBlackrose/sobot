import { PROMPT_END, type GptMsg, type GptState } from '../shared/gpt';

/**
 * Runs on chatgpt.com and does nothing until the extension's background asks.
 * It only reads the page state, types a prompt and presses Send; the background
 * drives the timing, because timers in a background tab are slowed down by Chrome.
 *
 * ChatGPT's markup changes from time to time: every selector lives here.
 */
const SEL = {
  composer: ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'textarea[data-testid="prompt-textarea"]', 'form textarea', 'div[contenteditable="true"]'],
  send: ['button[data-testid="send-button"]', '#composer-submit-button', 'button[aria-label*="Send prompt" i]', 'button[aria-label^="Send" i]'],
  stop: ['button[data-testid="stop-button"]', 'button[aria-label^="Stop streaming" i]', 'button[aria-label^="Stop generating" i]', 'button[aria-label="Stop" i]'],
  assistant: '[data-message-author-role="assistant"]',
  user: '[data-message-author-role="user"]',
  turn: 'article, [data-testid^="conversation-turn"]',
  /** Buttons that only appear under a reply once it is complete. */
  done: ['[data-testid="copy-turn-action-button"]', '[data-testid="good-response-turn-action-button"]', 'button[aria-label*="Good response" i]'],
  login: ['[data-testid="login-button"]', 'a[href*="/auth/login"]', 'button[data-testid="signup-button"]'],
  error: ['[role="alert"]', '.text-token-text-error', '[data-testid*="error"]'],
};

const first = <T extends Element = HTMLElement>(sels: string[], root: ParentNode = document) => {
  for (const s of sels) {
    const el = root.querySelector<T>(s);
    if (el) return el;
  }
  return null;
};
const textOf = (el: Element | null | undefined) => ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? '').trim();
const squash = (s: string) => s.replace(/\s+/g, '');

export function readState(): GptState {
  const users = document.querySelectorAll(SEL.user).length;
  let replies = [...document.querySelectorAll<HTMLElement>(SEL.assistant)];
  // Layout fallback: no role markers, so take every turn after the user's message as the reply.
  if (!replies.length) {
    const turns = [...document.querySelectorAll<HTMLElement>(SEL.turn)].filter((t) => !t.querySelector(SEL.user));
    if (turns.length && (users || document.querySelectorAll(SEL.turn).length > turns.length)) replies = turns.filter((t) => t.querySelector('.markdown'));
  }
  const last = replies[replies.length - 1];
  const turn = last?.closest<HTMLElement>(SEL.turn) ?? last?.parentElement?.parentElement ?? null;
  const composer = first(SEL.composer);
  const page = textOf(document.querySelector('main') ?? document.body);
  const end = page.lastIndexOf(PROMPT_END);
  const codes = last?.querySelectorAll('pre code');
  const code = codes?.length ? codes[codes.length - 1].textContent : null;
  return {
    ready: !!first(SEL.composer),
    login: !!first(SEL.login) || /auth\.openai\.com|\/auth\/login/.test(location.href),
    generating: !!first(SEL.stop),
    count: replies.length,
    text: textOf(last?.querySelector('.markdown') ?? last),
    code: code?.trim() || null,
    error: textOf(first(SEL.error)).slice(0, 300),
    users,
    draft: composer ? squash(composerText(composer)).length : 0,
    done: !!turn && !!first(SEL.done, turn),
    after: end < 0 ? '' : page.slice(end + PROMPT_END.length).trim(),
  };
}

function composerText(el: HTMLElement) {
  return el instanceof HTMLTextAreaElement ? el.value : textOf(el);
}

/** Put the prompt in the message box. Returns how many non-space characters ended up there. */
export function typePrompt(text: string): number {
  const el = first(SEL.composer);
  if (!el) return 0;
  el.focus();
  const want = squash(text).length;
  if (el instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return squash(el.value).length;
  }
  const have = () => squash(composerText(el)).length;
  // 1. A paste event: the editor inserts plain text exactly as a real paste would, and it works without window focus.
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  } catch {
    /* fall through */
  }
  if (have() >= want * 0.95) return have();
  // 2. The editing command (needs the tab to have focus).
  try {
    const sel = getSelection();
    sel?.selectAllChildren(el);
    document.execCommand('insertText', false, text);
  } catch {
    /* fall through */
  }
  if (have() >= want * 0.95) return have();
  // 3. Write the paragraphs directly and tell the editor something changed.
  el.replaceChildren(
    ...text.split('\n').map((line) => {
      const p = document.createElement('p');
      p.textContent = line;
      return p;
    }),
  );
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return have();
}

/** Press Send. False when the button is not there or still disabled. */
export function submitPrompt(how?: 'button' | 'enter'): boolean {
  const composer = first(SEL.composer);
  if (first(SEL.stop) || !composer || !squash(composerText(composer))) return false;
  const scope: ParentNode = composer?.closest('form') ?? document;
  const btn = first<HTMLButtonElement>(SEL.send, scope) ?? first<HTMLButtonElement>(SEL.send);
  if (how !== 'enter' && btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && !btn.matches(SEL.stop.join(','))) {
    btn.click();
    return true;
  }
  if (how === 'enter' || (!btn && how !== 'button')) {
    // No send button found: Enter submits in the message box.
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    composer.focus();
    for (const t of ['keydown', 'keypress', 'keyup']) composer.dispatchEvent(new KeyboardEvent(t, opts));
    return true;
  }
  return false;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg: GptMsg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg.type === 'gpt.state') reply(readState());
    else if (msg.type === 'gpt.type') reply(typePrompt(msg.text));
    else if (msg.type === 'gpt.submit') reply(submitPrompt(msg.how));
    else return false;
    return false;
  });
}
