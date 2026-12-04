import { buildGptPrompt, extractJson } from '../shared/gpt';
import { getSettings } from '../shared/settings';
import { askChatGpt } from './chatgpt';

export class LlmError extends Error {}

interface ChatOpts {
  system: string;
  user: string;
  /** JSON schema for a strict structured response. Omit for plain text. */
  schema?: { name: string; schema: Record<string, unknown> };
  temperature?: number;
}

/**
 * One provider-neutral entry point. Either drives the ChatGPT website with the
 * user's subscription, or talks to any OpenAI-compatible /chat/completions
 * endpoint with an API key.
 */
export async function chat<T = string>(opts: ChatOpts): Promise<T> {
  const s = await getSettings();
  if (s.aiProvider === 'chatgpt') {
    // The website has no structured-output mode, so every reply is requested as JSON and checked here.
    const schema = opts.schema?.schema ?? obj({ text: { type: 'string' } });
    const keys = Object.keys((schema.properties as Record<string, unknown>) ?? {});
    const prompt = buildGptPrompt(opts.system, opts.user, schema);
    let raw = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      raw = await askChatGpt(prompt, s);
      const parsed = extractJson<Record<string, unknown>>(raw);
      if (parsed && keys.every((k) => k in parsed)) return (opts.schema ? parsed : String(parsed.text).trim()) as T;
    }
    if (!opts.schema && raw) return raw.trim() as T;
    throw new LlmError('ChatGPT did not reply in the expected format.');
  }
  if (!s.openaiKey) throw new LlmError('No OpenAI API key set. Add it in Settings.');
  const body: Record<string, unknown> = {
    model: s.openaiModel,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
  };
  if (opts.temperature !== undefined) body.temperature = opts.temperature;
  if (opts.schema) {
    body.response_format = { type: 'json_schema', json_schema: { ...opts.schema, strict: true } };
  }

  let lastErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${s.openaiBaseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.openaiKey}` },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const json = await res.json();
      const msg = json.choices?.[0]?.message;
      if (msg?.refusal) throw new LlmError(`Model refused: ${msg.refusal}`);
      const text: string = msg?.content ?? '';
      if (!opts.schema) return text.trim() as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new LlmError('Model returned invalid JSON');
      }
    }
    lastErr = `${res.status} ${(await res.text()).slice(0, 300)}`;
    // Some models reject a custom temperature; drop it and retry once.
    if (res.status === 400 && /temperature/i.test(lastErr) && 'temperature' in body) {
      delete body.temperature;
      continue;
    }
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
  throw new LlmError(`OpenAI request failed: ${lastErr}`);
}

/** Strict-mode schemas need every key required and additionalProperties false. */
export function obj(properties: Record<string, unknown>) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
