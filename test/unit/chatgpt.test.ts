// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readState, submitPrompt, typePrompt } from '../../src/content/chatgpt';
import { buildGptPrompt, extractJson, finishedAnswer } from '../../src/shared/gpt';

describe('chatgpt engine', () => {
  it('pulls the JSON object out of whatever the chat page shows', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Sure, here it is:\n```json\n{"text":"hi {there}"}\n```\nAnything else?')).toEqual({ text: 'hi {there}' });
    expect(extractJson('json\nCopy code\n{"score": 72, "reason": "ok"}')).toEqual({ score: 72, reason: 'ok' });
    expect(extractJson('{“score”: 5}')).toEqual({ score: 5 });
    expect(extractJson('no json here')).toBeUndefined();
    expect(extractJson('[1,2]')).toBeUndefined();
    expect(extractJson(null)).toBeUndefined();
    expect(buildGptPrompt('SYS', 'USER', { type: 'object' })).toMatch(/^SYS\n\nUSER\n\n---\n[\s\S]*"type":"object"/);
  });
  it('reads the chat page state, types the prompt and presses send', () => {
    document.body.innerHTML = `
      <div data-message-author-role="assistant"><div class="markdown"><p>old</p></div></div>
      <div data-message-author-role="assistant"><div class="markdown"><p>Here:</p><pre><code>{"a": 1}</code></pre></div></div>
      <form><textarea data-testid="prompt-textarea"></textarea><button data-testid="send-button" disabled>Send</button></form>`;
    expect(readState()).toMatchObject({ ready: true, login: false, generating: false, count: 2, code: '{"a": 1}' });
    const btn = document.querySelector('button')!;
    let clicks = 0;
    btn.addEventListener('click', () => clicks++);
    expect(submitPrompt()).toBe(false);
    expect(typePrompt('line one\nline two')).toBe('lineonelinetwo'.length);
    btn.disabled = false;
    expect(submitPrompt()).toBe(true);
    expect(clicks).toBe(1);
    btn.dataset.testid = 'stop-button';
    expect(readState().generating).toBe(true);
    expect(submitPrompt()).toBe(false);
    document.body.innerHTML = '<button data-testid="login-button">Log in</button>';
    expect(readState()).toMatchObject({ ready: false, login: true, count: 0 });
  });
});

describe('answer detection', () => {
  const prompt = buildGptPrompt('SYS', 'USER', { type: 'object', properties: { a: {} } });
  it('finds the reply even when none of the known ChatGPT element names are on the page', () => {
    document.body.innerHTML = '<main><div id="u"></div><span>Show more</span><section><header>JSON</header><div id="r"></div></section><button aria-label="Stop something">x</button></main>';
    document.querySelector('#u')!.textContent = prompt;
    const r = document.querySelector('#r')!;
    expect(finishedAnswer(readState())).toBe('');
    r.textContent = '{"a": [{"b": 1}, {"b"';
    expect(finishedAnswer(readState())).toBe(''); // still being written
    r.textContent = '{"a": [{"b": 1}, {"b": 2}]}';
    expect(extractJson(finishedAnswer(readState()))).toEqual({ a: [{ b: 1 }, { b: 2 }] });
  });
});
