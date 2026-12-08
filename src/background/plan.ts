import { DECLINE, matchOption, norm, questionKey, resolveField, reusableAnswer } from '../shared/classify';
import { db, logEvent } from '../shared/db';
import { hasResume, scopedId } from '../shared/settings';
import type { FieldIn, FieldPlan } from '../shared/messages';
import type { Job, Profile } from '../shared/types';
import { answerQuestions, coverLetter, type QuestionIn } from './ai';

const HAS_OPTIONS = new Set(['select', 'radio', 'checkbox', 'combobox']);
const CONSENT = /\b(agree|consent|acknowledge|privacy|terms|certify|confirm|understand|accurate|true and complete)\b/;
const COVER = /\bcover ?letter\b/;

/** Map an answer onto the field's options; handles multi-select answers joined by ";". */
export function fitToOptions(f: Pick<FieldIn, 'kind' | 'options' | 'multi'>, answer: string, rule?: string): string | undefined {
  // A text box has no "decline" to pick, so it gets the words.
  if (answer === DECLINE && !f.options.length) return HAS_OPTIONS.has(f.kind) ? undefined : 'Prefer not to say';
  if (!HAS_OPTIONS.has(f.kind) || !f.options.length) return answer || undefined;
  if (f.multi) {
    const picks = answer
      .split(/;|\n/)
      .map((a) => matchOption(f.options, a.trim(), rule))
      .filter((x): x is string => !!x);
    return picks.length ? [...new Set(picks)].join('; ') : undefined;
  }
  return matchOption(f.options, answer, rule);
}

/**
 * Decide what to do with every field, in strict priority order:
 * profile rules -> remembered answers -> the model. Knockout questions never
 * reach the model, and anything uncertain is blocked for the human.
 */
export async function planFields(job: Partial<Job>, profile: Profile, fields: FieldIn[]): Promise<FieldPlan[]> {
  const d = await db();
  const plans = new Map<string, FieldPlan>();
  const forAi: FieldIn[] = [];
  let letter: string | undefined;
  const getLetter = async () => (letter ??= await coverLetter(job, profile));

  for (const f of fields) {
    const base = { id: f.id, label: f.label, required: f.required };
    const put = (p: FieldPlan) => plans.set(f.id, p);
    const blockOrSkip = (reason: string) =>
      put(f.required ? { ...base, action: 'block', reason, source: 'skipped', confidence: 0 } : { ...base, action: 'skip', reason, source: 'skipped', confidence: 0 });

    if (f.current && f.kind !== 'file') {
      put({ ...base, action: 'skip', reason: 'Already filled', source: 'profile', confidence: 1 });
      continue;
    }
    if (!f.label) {
      blockOrSkip('Could not read this question');
      continue;
    }
    const singleCheckbox = f.kind === 'checkbox' && !f.multi;
    if (singleCheckbox) {
      if (f.required && CONSENT.test(norm(f.label))) put({ ...base, action: 'fill', value: 'Yes', source: 'profile', confidence: 1 });
      else blockOrSkip('Optional checkbox left unticked');
      continue;
    }

    const r = resolveField(f.label, f.kind, profile);
    if (r.type === 'blocked') {
      put({ ...base, action: 'block', reason: r.reason, source: 'skipped', confidence: 0 });
      continue;
    }
    if (r.type === 'resume') {
      if (f.current) put({ ...base, action: 'skip', reason: 'Already attached', source: 'profile', confidence: 1 });
      else if (hasResume(profile)) put({ ...base, action: 'resume', source: 'profile', confidence: 1 });
      else put({ ...base, action: 'block', reason: 'Add your work history or upload a resume file in Profile', source: 'skipped', confidence: 0 });
      continue;
    }
    if (r.type === 'coverLetterFile') {
      if (!f.required) put({ ...base, action: 'skip', reason: 'Optional cover letter file', source: 'skipped', confidence: 0 });
      else put({ ...base, action: 'textFile', value: await getLetter(), fileName: 'Cover Letter.txt', source: 'ai', confidence: 0.85 });
      continue;
    }
    if (r.type === 'value') {
      const v = fitToOptions(f, r.value, r.rule);
      if (v) put({ ...base, action: 'fill', value: v, source: 'profile', confidence: 1 });
      else if (r.rule?.startsWith('eeo:')) blockOrSkip('None of the options matches your profile, and none declines to answer');
      else put({ ...base, action: 'block', reason: `None of the options matches your profile answer "${r.value}"`, source: 'skipped', confidence: 0 });
      continue;
    }

    // Unknown to the rules: cover letter text, then memory, then the model.
    if (f.kind === 'textarea' && COVER.test(norm(f.label))) {
      put({ ...base, action: 'fill', value: await getLetter(), source: 'ai', confidence: 0.85 });
      continue;
    }
    const mem = await d.get('answers', scopedId(profile.id, questionKey(f.label)));
    // Rows saved before this rule existed are checked too.
    if (mem && reusableAnswer(f.label, mem.answer, job.company)) {
      const v = fitToOptions(f, mem.answer);
      if (v) {
        put({ ...base, action: 'fill', value: v, source: 'memory', confidence: mem.source === 'user' ? 1 : 0.85 });
        mem.uses++;
        await d.put('answers', mem);
        continue;
      }
    }
    forAi.push(f);
  }

  if (forAi.length) {
    let answers: Awaited<ReturnType<typeof answerQuestions>> = [];
    try {
      answers = await answerQuestions(job, profile, forAi.map<QuestionIn>((f) => ({ id: f.id, label: f.label, kind: f.kind, options: f.options, required: f.required, multi: f.multi })));
    } catch (e) {
      await logEvent('error', `AI answering failed: ${(e as Error).message}`, job.id);
    }
    for (const f of forAi) {
      const base = { id: f.id, label: f.label, required: f.required };
      const a = answers.find((x) => x.id === f.id);
      const v = a?.answer ? fitToOptions(f, a.answer) : undefined;
      const conf = Math.max(0, Math.min(1, a?.confidence ?? 0));
      if (v && conf >= 0.5) plans.set(f.id, { ...base, action: 'fill', value: v, source: 'ai', confidence: conf });
      else if (f.required) plans.set(f.id, { ...base, action: 'block', reason: 'AI could not answer this truthfully from your resume', source: 'skipped', confidence: 0 });
      else plans.set(f.id, { ...base, action: 'skip', reason: 'Optional, no confident answer', source: 'skipped', confidence: 0 });
    }
  }
  return fields.map((f) => plans.get(f.id)!);
}

/** Remember what was actually submitted so the same question is free next time. Answers written for this one company are not kept. */
export async function learnAnswers(items: { label: string; value: string; edited: boolean }[], profile: Profile, humanSubmitted: boolean, company = '') {
  const d = await db();
  for (const it of items) {
    if (!reusableAnswer(it.label, it.value, company)) continue;
    // Anything the profile rules own is not memorised: the profile stays the single source.
    if (resolveField(it.label, 'text', profile).type !== 'unknown') continue;
    const key = scopedId(profile.id, questionKey(it.label));
    const cur = await d.get('answers', key);
    const source = it.edited || humanSubmitted ? 'user' : 'ai';
    if (cur?.source === 'user' && source === 'ai') continue;
    await d.put('answers', { key, profileId: profile.id, question: it.label, answer: it.value, source, uses: cur?.uses ?? 0, updatedAt: Date.now() });
  }
}
