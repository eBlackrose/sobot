import type { Settings } from './types';
import type { Profile } from './types';

/** Who the email is for decides what they care about and which shapes suit them. */
export type Audience = 'founder' | 'engineering' | 'recruiter' | 'peer' | 'other';

export function audience(title = ''): Audience {
  const t = title.toLowerCase();
  if (/\b(recruit\w*|talent|people ops|people operations|human resources|hr|sourcer)\b/.test(t)) return 'recruiter';
  if (/\b(founder|co-?founder|ceo|chief executive|owner|president)\b/.test(t)) return 'founder';
  if (/\b(cto|chief technology|vp|vice president|head|director|lead|manager|principal|staff)\b/.test(t) && /\b(cto|engineer\w*|technology|technical|software|platform|product|data|infrastructure|design)\b/.test(t)) return 'engineering';
  if (/\b(engineer|developer|programmer|designer|scientist|architect)\b/.test(t)) return 'peer';
  return 'other';
}

export const AUDIENCE_NOTE: Record<Audience, string> = {
  founder: 'A founder. Cares about what the company is building and whether you can ship without hand-holding. Short on time.',
  engineering: 'An engineering leader. Cares about how you work and what you have actually built. Dislikes sales talk.',
  recruiter: 'A recruiter. Cares about fit and logistics: the role, your level, stack, location and time zone. Not technical depth.',
  peer: 'Someone who would be your teammate, not the hiring decision maker. Write as one engineer to another and ask about the team, not for a favour.',
  other: 'Their link to this role is unclear. Keep it short and ask who the right person is if it is not them.',
};

export interface Shape {
  id: string;
  for: Audience[];
  /** How the email is built, told to the writer. */
  how: string;
}

/** Several ways to build a first email, so two people never get the same letter with the names swapped. */
export const SHAPES: Shape[] = [
  {
    id: 'their-work',
    for: ['founder', 'engineering'],
    how: 'Open with one specific thing the company is building or a problem the posting describes, in your own plain words (not their marketing words). Then one sentence on something similar you built. Then say you applied and ask if they would take a look.',
  },
  {
    id: 'one-story',
    for: ['founder', 'engineering', 'peer'],
    how: 'Say you applied in the first sentence. Then tell one piece of work as a tiny story: what was broken or missing, what you built. No list of achievements. End by asking for a short chat if it sounds relevant.',
  },
  {
    id: 'short-note',
    for: ['founder', 'engineering', 'recruiter', 'other'],
    how: 'The plainest of the shapes. You applied, who you are in one line (current or last job and what you do there), why this role and not just any role, and a simple ask.',
  },
  {
    id: 'question',
    for: ['engineering', 'peer'],
    how: 'Open with a real question about how their team works or about the product, one that someone in the recipient\'s job could answer in a line and that your own experience makes you curious about. Then say you applied and give one line of background. No other ask: the question is the ask.',
  },
  {
    id: 'fit',
    for: ['recruiter', 'other'],
    how: 'Say you applied and for which role. Give the facts a recruiter screens on in one or two plain sentences: years, main stack, where you are based and that you work remote. Ask if there is anything else they need from you.',
  },
];

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** A shape that suits this person and that nobody else at the company has been sent yet, when one is left. */
export function pickShape(title: string | undefined, seed: string, used: string[] = []): Shape {
  const fits = SHAPES.filter((x) => x.for.includes(audience(title)));
  const fresh = fits.filter((x) => !used.includes(x.id));
  const pool = fresh.length ? fresh : fits;
  return pool[hash(seed) % pool.length];
}

/** Name, LinkedIn and portfolio. No phone number: a stranger does not need it. */
export function signature(p: Pick<Profile, 'firstName' | 'lastName' | 'linkedin' | 'portfolio'>, custom = ''): string {
  return custom.trim() || [`${p.firstName} ${p.lastName}`.trim(), p.linkedin, p.portfolio].filter(Boolean).join('\n');
}

const STOCK: [RegExp, string][] = [
  [/\balign(s|ed)?( closely| well| perfectly)? with\b|\bclosely aligned\b/i, '"aligns with"'],
  [/\bI(?:'d| would) (like|love) to bring\b/i, '"I\'d like to bring"'],
  [/\b(excited|thrilled|passionate|eager)\b/i, '"excited" and the like'],
  [/\bI hope this (email|message|note)\b|\bfinds you well\b/i, '"I hope this finds you well"'],
  [/\b(leverage|synergy|spearhead\w*|cutting[- ]edge|fast[- ]paced|seamless\w*|robust|proven track record|deep expertise|resonates?|keen interest|strong fit|perfect fit|great fit|at the intersection)\b/i, 'buzzwords'],
  [/\b(same|that) (ownership|focus|combination|energy|mindset|approach|rigor)\b/i, '"bring that same focus"'],
  [/\bthroughout my career\b|\bin my (current|previous) role as\b/i, 'resume phrases'],
  [/—|–/, 'long dashes'],
  [/^\s*[-*•]\s/m, 'bullet lists'],
  [/\[[A-Z][^\]]*\]/, 'placeholders in brackets'],
];

/**
 * What makes a draft read as machine-written. Empty when it is fine.
 * `names` are the company and job title, whose own digits (Web3, 3D) do not count as figures.
 */
export function emailProblems(body: string, names: string[] = [], maxWords = 110): string[] {
  const out: string[] = [];
  let text = body;
  for (const n of names) if (n) text = text.split(n).join(' ');
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words > maxWords) out.push(`it is ${words} words; keep it under ${maxWords}`);
  const withFigures = text.split(/(?<=[.!?])\s+|\n+/).filter((x) => /\d/.test(x));
  const figures = text.match(/\d[\d,.]*/g) ?? [];
  if (withFigures.length > 2 || figures.length > 3) out.push('it reads like a list of metrics; keep at most two figures and say the rest in words');
  for (const [re, what] of STOCK) if (re.test(text)) out.push(`it uses ${what}`);
  return out;
}

/** Why emails that are written are not going out by themselves, in the order to fix it. Nothing when they are. */
export function waitingWhy(s: Pick<Settings, 'outreach' | 'autopilot' | 'googleClientId'>, connected: boolean): string {
  if (s.outreach === 'off') return 'Outreach is off: nothing is written or sent.';
  if (s.outreach === 'draft') return 'Outreach is set to "Write drafts", so every email waits for your approval. Choose "Send by itself" above to let them go out.';
  if (!s.googleClientId) return 'Emails wait because Gmail is not set up yet. Follow the steps below.';
  if (!connected) return 'Emails wait because Gmail is not connected. Press Connect Gmail.';
  if (!s.autopilot) return 'Emails wait because Autopilot is off. Sobot sends by itself only while Autopilot is on (the switch at the top).';
  return '';
}
