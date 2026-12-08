import { wordings } from './options';
import type { Profile } from './types';

/**
 * Deterministic question classification. Everything here is answered from the
 * profile and never by the model; if the profile has no value the field is
 * left for the human ("blocked").
 */
export type FieldKind = 'text' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file' | 'combobox';

export type Resolution =
  | { type: 'value'; value: string; source: 'profile' }
  | { type: 'blocked'; reason: string } // must be answered by the human
  | { type: 'resume' }
  | { type: 'coverLetterFile' }
  | { type: 'unknown' }; // free for memory / AI

export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Stable key for answer memory. */
export const questionKey = (label: string) => norm(label).replace(/\b(please|kindly|optional|required)\b/g, '').replace(/\s+/g, ' ').trim();

type Rule = {
  test: RegExp;
  not?: RegExp;
  get: (p: Profile) => string;
  knockout?: boolean;
  /** Never answered by the bot, whatever the profile holds. */
  never?: boolean;
  label: string;
  /** Answer is Yes/No: only valid for choice fields, a free-text box wants a sentence. */
  choiceOnly?: boolean;
  /** Answer is free text: not valid for choice fields. */
  textOnly?: boolean;
};

const isText = (k: FieldKind) => k === 'text' || k === 'textarea';

const yn = (v: '' | 'yes' | 'no') => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '');

/**
 * Order matters. Sponsorship is checked before authorization because
 * "will you require sponsorship for work authorization" mentions both.
 */
const RULES: Rule[] = [
  // --- never guess: block outright ---
  { label: 'sensitive id', test: /\b(ssn|social security|national id|passport number|driver'?s licen[cs]e number|date of birth|birth ?date|\bdob\b)\b/, get: () => '', knockout: true, never: true },
  { label: 'references', test: /\breference(s)?\b.*\b(name|email|phone|contact)\b|\bprovide .*references\b/, get: () => '', knockout: true, never: true },
  { label: 'clearance', test: /\bsecurity clearance\b/, get: () => '', knockout: true, never: true },

  // --- knockout questions: profile only ---
  { label: 'sponsorship', test: /\bsponsor(ship)?\b|\bvisa\b.*\b(require|need)\b|\b(require|need)\b.*\bvisa\b/, get: (p) => yn(p.requiresSponsorship), knockout: true, choiceOnly: true },
  { label: 'work authorization', test: /\b(legally )?(authori[sz]ed|eligible|permitted|right|entitled)\b.*\bwork\b|\bwork authori[sz]ation\b|\bwork permit\b/, get: (p) => yn(p.authorizedToWork), knockout: true, choiceOnly: true },
  { label: 'authorization detail', test: /\b(citizenship|immigration|visa) status\b|\bcitizen\b/, get: (p) => p.workAuthorization, knockout: true },
  { label: 'relocate', test: /\brelocat(e|ion|ing)\b/, get: (p) => yn(p.willingToRelocate), knockout: true, choiceOnly: true },
  { label: 'salary', test: /\b(salary|compensation|pay|remuneration|base)\b.*\b(expect|requirement|desired|range|target)|\b(expected|desired|target)\b.*\b(salary|compensation|pay|ctc)\b/, get: (p) => p.salaryExpectation, knockout: true },
  { label: 'notice period', test: /\bnotice period\b/, get: (p) => p.noticePeriod, knockout: true },
  { label: 'start date', test: /\b(start date|when (can|could) you start|earliest .*start|available to start|availability to start)\b/, get: (p) => p.earliestStartDate, knockout: true },

  // --- voluntary self-identification (empty profile => decline) ---
  { label: 'eeo:gender', test: /\bgender\b|\bsex\b/, not: /\bpronoun/, get: (p) => p.gender || DECLINE },
  { label: 'eeo:hispanic', test: /\bhispanic\b|\blatin[oax]\b/, get: (p) => p.hispanicLatino || DECLINE },
  { label: 'eeo:race', test: /\brace\b|\bethnic(ity)?\b/, get: (p) => p.race || DECLINE },
  { label: 'eeo:veteran', test: /\bveteran\b/, get: (p) => p.veteranStatus || DECLINE },
  { label: 'eeo:disability', test: /\bdisabilit(y|ies)\b/, get: (p) => p.disabilityStatus || DECLINE },
  { label: 'pronouns', test: /\bpronouns?\b/, get: (p) => p.pronouns },

  // --- identity & contact ---
  { label: 'first name', test: /\b(first|given) name\b/, get: (p) => p.firstName },
  { label: 'last name', test: /\b(last|family) name\b|\bsurname\b/, get: (p) => p.lastName },
  { label: 'preferred name', test: /\b(preferred|nick) ?name\b/, get: (p) => p.preferredName || p.firstName },
  { label: 'full name', test: /^(full |legal |your )?name$|\bfull name\b|\blegal name\b/, get: (p) => `${p.firstName} ${p.lastName}`.trim() },
  { label: 'email', test: /\be ?mail\b/, get: (p) => p.email },
  { label: 'phone', test: /\b(phone|mobile|telephone|cell)\b/, not: /\b(country code|extension|type)\b/, get: (p) => p.phone },
  { label: 'linkedin', test: /\blinked ?in\b/, get: (p) => p.linkedin },
  { label: 'github', test: /\bgit ?hub\b/, get: (p) => p.github },
  { label: 'twitter', test: /\btwitter\b|^x( profile| url)?$/, get: (p) => p.twitter },
  { label: 'portfolio', test: /\b(portfolio|personal (web)?site|website|blog)\b/, get: (p) => p.portfolio },
  { label: 'postal code', test: /\b(zip|postal) ?(code)?\b/, get: (p) => p.postalCode },
  { label: 'street address', test: /\b(street )?address( line 1)?\b/, not: /\be ?mail\b/, get: (p) => p.address },
  { label: 'city', test: /^city$|\bcity\b(?!.*\bstate\b)/, get: (p) => p.city },
  { label: 'state', test: /^(state|province|region)$|\bstate\/province\b/, get: (p) => p.state },
  { label: 'country', test: /\bcountry\b/, not: /\bcode\b/, get: (p) => p.country },
  { label: 'location', test: /\b(current )?location\b|\bwhere are you (currently )?(based|located)\b|\bcity (and|&|,) state\b/, get: (p) => [p.city, p.state, p.country].filter(Boolean).join(', ') },
  // "Current or most recent" can be answered from the work history (most recent first). Plain "current" cannot: the person may be between jobs.
  { label: 'most recent company', test: /\bmost recent (company|employer)\b/, get: (p) => p.currentCompany || p.work[0]?.company || '' },
  { label: 'most recent title', test: /\bmost recent (job )?(title|role|position)\b/, get: (p) => p.currentTitle || p.work[0]?.title || '' },
  { label: 'current company', test: /\b(current|present) (company|employer)\b|^(company|employer|org(anization)?)$/, get: (p) => p.currentCompany },
  { label: 'current title', test: /\b(current|present) (job )?(title|role|position)\b|^(job )?title$/, get: (p) => p.currentTitle },
  { label: 'years of experience', test: /\b(total )?years of (professional |relevant |work )?experience\b/, not: /\bwith\b|\bin\b .+|\d|\bminimum\b|\bat least\b/, get: (p) => p.yearsOfExperience, textOnly: true },
  { label: 'school', test: /^(school|university|college|institution)( name)?$/, get: (p) => p.education[0]?.school ?? '' },
  { label: 'degree', test: /^degree$|\bhighest (level of )?(degree|education)\b/, get: (p) => p.education[0]?.degree ?? '' },
  { label: 'field of study', test: /\b(field of study|major|discipline)\b/, get: (p) => p.education[0]?.field ?? '' },
];

export const DECLINE = '__decline__';

const RESUME = /\b(resume|résumé|cv|curriculum vitae)\b/;
const COVER = /\bcover ?letter\b/;

export function resolveField(label: string, kind: FieldKind, profile: Profile): Resolution & { rule?: string } {
  const n = norm(label);
  if (kind === 'file') {
    if (COVER.test(n)) return { type: 'coverLetterFile' };
    if (RESUME.test(n) || /resume|cv/.test(label.toLowerCase())) return { type: 'resume' };
    return { type: 'blocked', reason: 'Unrecognised file upload' };
  }
  for (const r of RULES) {
    if (!r.test.test(n) || r.not?.test(n)) continue;
    // Wrong shape of question for this rule: let memory or the AI (which is told these facts) handle it.
    if ((r.choiceOnly && isText(kind)) || (r.textOnly && !isText(kind))) return { type: 'unknown', rule: r.label };
    const value = r.get(profile);
    if (value) return { type: 'value', value, source: 'profile', rule: r.label };
    if (r.knockout) return { type: 'blocked', reason: r.never ? `Needs your answer (${r.label}). Sobot never answers this one for you.` : `Needs your answer (${r.label}). Set it in Profile to automate.`, rule: r.label };
    return { type: 'unknown', rule: r.label };
  }
  return { type: 'unknown' };
}

/** Questions written for one company or one role: the answer for the last company is wrong for the next. */
const PER_JOB = /\bwhy\b|\b(interest|excit|motivat|attract|appeal)\w*\b/;

/**
 * Whether a submitted answer may be used again on another company's form.
 * Knockout questions stay with the profile (also when a form asks them as free
 * text), and anything written for one company is written again for the next:
 * a long text, a "why us" question, or an answer that names the company.
 */
export function reusableAnswer(label: string, value: string, company = ''): boolean {
  const n = norm(label);
  if (!n || !value.trim() || value.length > 160) return false;
  if (COVER.test(n) || PER_JOB.test(n)) return false;
  if (RULES.find((r) => r.test.test(n) && !r.not?.test(n))?.knockout) return false;
  const c = norm(company);
  return !(c && norm(value).includes(c));
}

/**
 * Questions that stopped a form because the profile has no answer for them
 * ("salary", "sponsorship"), read from the reason the form filler gave, and
 * still unanswered in this profile. The next form would stop at the same
 * question, so applying waits for the person instead of using up the jobs.
 */
export function profileHolds(reason: string | undefined, p: Profile): string[] {
  const asked = [...(reason ?? '').matchAll(/Needs your answer \(([^)]+)\)\. Set it in Profile/g)].map((m) => m[1]);
  return stillUnanswered(asked, p);
}

/** Which of these questions the profile still cannot answer. */
export function stillUnanswered(labels: string[], p: Profile): string[] {
  return [...new Set(labels)].filter((l) => {
    const r = RULES.find((x) => x.label === l);
    return !!r && !r.never && !r.get(p);
  });
}

const DECLINE_RE = /\b(decline|prefer not|don'?t (wish|want)|do not (wish|want)|not to (say|answer|disclose|identify)|choose not|rather not)\b/;
const YES_RE = /^(yes|y|true|i do|i am|i will|i have)\b/;
const NO_RE = /^(no|n|false|i do not|i don'?t|i am not|i will not|i have not)\b/;

/**
 * Pick the option that best matches a desired answer. Returns undefined when
 * nothing is a confident match, so the caller blocks instead of guessing.
 * With a rule name, the other wordings of a profile answer count too.
 */
export function matchOption(options: string[], desired: string, rule?: string): string | undefined {
  const opts = options.map((o) => ({ raw: o, n: norm(o) })).filter((o) => o.n && !/^(select|choose|please select)\b|^-+$/.test(o.n));
  if (desired === DECLINE) return opts.find((o) => DECLINE_RE.test(o.n))?.raw;
  const d = norm(desired);
  if (!d) return undefined;
  const exact = opts.find((o) => o.n === d);
  if (exact) return exact.raw;
  const also = wordings(rule, desired, norm);
  if (also) {
    const hits = opts.filter((o) => also.test(o.n) && !DECLINE_RE.test(o.n));
    if (hits.length === 1) return hits[0].raw;
    // Likeness is no guide here: "Female" contains "male".
    if (hits.length > 1 || /^(eeo:|pronouns|authorization)/.test(rule!)) return undefined;
  }
  if (YES_RE.test(d) || NO_RE.test(d)) {
    const want = YES_RE.test(d) ? YES_RE : NO_RE;
    const hits = opts.filter((o) => want.test(o.n));
    if (hits.length === 1) return hits[0].raw;
    if (hits.length > 1) return undefined;
  }
  const starts = opts.filter((o) => o.n.startsWith(d) || d.startsWith(o.n));
  if (starts.length === 1) return starts[0].raw;
  const contains = opts.filter((o) => o.n.includes(d) || d.includes(o.n));
  if (contains.length === 1) return contains[0].raw;
  // token overlap, require a clear winner
  const dt = new Set(d.split(' '));
  const scored = opts
    .map((o) => {
      const ot = o.n.split(' ');
      const hit = ot.filter((t) => dt.has(t)).length;
      return { o, s: hit / Math.max(ot.length, dt.size) };
    })
    .sort((a, b) => b.s - a.s);
  if (scored[0] && scored[0].s >= 0.6 && scored[0].s - (scored[1]?.s ?? 0) >= 0.2) return scored[0].o.raw;
  return undefined;
}
