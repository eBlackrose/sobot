/** What the ChatGPT page looks like right now, as reported by the content script. */
export interface GptState {
  /** The message box is on the page. */
  ready: boolean;
  /** The page is asking the user to sign in. */
  login: boolean;
  /** A reply is still being written. */
  generating: boolean;
  /** Number of assistant replies in the chat. */
  count: number;
  /** Text of the last reply. */
  text: string;
  /** Contents of the last code block in the last reply, if any. */
  code: string | null;
  /** An error banner shown by the page (rate limit, network). */
  error: string;
  /** Number of messages from the user in the chat. */
  users: number;
  /** Non-space characters still sitting in the message box. */
  draft: number;
  /** The last reply shows its finished-reply buttons (copy, etc.). */
  done: boolean;
  /** Everything the page shows after the end of our own prompt, found without relying on ChatGPT's markup. */
  after: string;
}

/** Last line of every prompt. Whatever the page shows after it is the reply. */
export const PROMPT_END = '[end of request]';

export type GptMsg = { type: 'gpt.state' } | { type: 'gpt.type'; text: string } | { type: 'gpt.submit'; how?: 'button' | 'enter' };

/** Pull one JSON object out of a model reply, tolerating code fences and stray prose around it. */
export function extractJson<T = unknown>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  const tries: string[] = [raw.trim()];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(raw.slice(a, b + 1));
  // Rendered chat text can turn straight quotes into curly ones.
  for (const t of [...tries]) tries.push(t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"));
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as T;
    } catch {
      /* try the next shape */
    }
  }
  return undefined;
}

/**
 * The finished answer on the page, or '' while there is none. Every prompt asks
 * for one JSON object, so an object that parses is an answer that is complete.
 */
export const finishedAnswer = (st: Pick<GptState, 'code' | 'text' | 'after'>): string => [st.code, st.text, st.after].find((t) => extractJson(t)) ?? '';

/** One self-contained prompt for the chat box: instructions, input, and the reply format. */
export function buildGptPrompt(system: string, user: string, schema: Record<string, unknown>) {
  return `${system}\n\n${user}\n\n---\nReply with exactly one JSON object inside a single \`\`\`json code block and nothing else: no text before or after it. Do not browse the web and do not ask follow-up questions. The object must match this JSON schema:\n${JSON.stringify(schema)}\n${PROMPT_END}`;
}
