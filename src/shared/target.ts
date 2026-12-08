import type { Job, Settings } from './types';

/** What a person is going for. It decides which titles are kept and what a resume puts first. */
export const TARGETS = {
  fullstack: { label: 'Full-stack', about: 'full-stack software engineering' },
  ai: { label: 'AI engineer', about: 'AI engineering (LLM and machine learning applications)' },
  both: { label: 'Full-stack + AI', about: 'full-stack software engineering and AI engineering' },
} as const;
export type Target = keyof typeof TARGETS;

/** A job limited to another country is kept only when it fits this well. */
export const ABROAD_FIT = 85;

const FULLSTACK = /\bfull[- ]?stack\b/i;
const SOFTWARE = /\b(software (development )?(engineer|developer)|swe|sde|(product|founding|web|application) (\w+ )?(engineer|developer)|web developer|member of technical staff)\b/i;
/** "Software Engineer, iOS" is a different job from a full-stack one. */
const SPECIALTY = /\b(back[- ]?end|front[- ]?end|ios|android|mobile|embedded|firmware|data|devops|sre|reliability|infrastructure|platform|cloud|network|security|qa|test|automation|quality|sdet|hardware|robotics|mechanical|electrical|graphics|game|salesforce|sap|database|machine learning|ml)\b/i;
const AI = /\b(ai|a\.i\.|llms?|gen ?ai|generative|ml|machine learning|nlp|agentic|deep learning)\b/i;
const MAKER = /\b(engineer|developer|member of technical staff)\b/i;
const NOT_AI_WORK = /\b(sales|solutions?|support|success|field|mechanical|electrical|hardware|qa|test|quality|security|data engineer|recruit\w*|manager)\b/i;

const isFullstack = (t: string) => FULLSTACK.test(t) || (SOFTWARE.test(t) && !SPECIALTY.test(t));
export const isAiTitle = (t: string) => AI.test(t) && MAKER.test(t) && !NOT_AI_WORK.test(t);

/** Does a job title belong to the target role? No target chosen yet counts as both. */
export function titleFits(title: string, target: Settings['target']): boolean {
  return (target !== 'ai' && isFullstack(title)) || (target !== 'fullstack' && isAiTitle(title));
}

const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
export const STATES = Object.entries(US_STATES);

// Abbreviations only in capitals, so that "us" and "in" in a sentence are not places.
const US = new RegExp(`\\b(US|USA|U\\.S\\.A?\\.?)(?![A-Za-z])|\\b([Uu]nited [Ss]tates|[Nn]orth America|[Aa]mericas)\\b|\\b(${Object.values(US_STATES).join('|')})\\b|, ?(${Object.keys(US_STATES).join('|')})\\b`);
const WORLD = /\b(worldwide|anywhere|global(ly)?|any country|any location)\b/i;
const ABROAD =
  /\b(canada|ontario|toronto|vancouver|montreal|mexico|brazil|argentina|colombia|chile|peru|latam|latin america|south america|united kingdom|uk|england|scotland|ireland|london|dublin|europe|eu|emea|eea|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|italy|netherlands|amsterdam|belgium|switzerland|zurich|austria|poland|warsaw|krakow|czechia|czech republic|prague|romania|bulgaria|serbia|croatia|hungary|ukraine|estonia|latvia|lithuania|greece|turkey|sweden|stockholm|norway|denmark|copenhagen|finland|israel|tel aviv|uae|dubai|saudi arabia|egypt|nigeria|kenya|south africa|africa|india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|pakistan|bangladesh|sri lanka|apac|asia|singapore|philippines|manila|vietnam|thailand|indonesia|malaysia|japan|tokyo|korea|china|hong kong|taiwan|australia|sydney|melbourne|new zealand)\b/i;

const isUs = (country: string) => !country.trim() || /^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i.test(country.trim());

/** Where people may work from, read from one piece of text: nothing when it names no place. */
function area(text: string, country: string): 'home' | 'abroad' | undefined {
  if (WORLD.test(text) && !/\b(anywhere|any location) (in|within)\b/i.test(text)) return 'home';
  const us = US.test(text);
  if (isUs(country)) return us ? 'home' : ABROAD.test(text) ? 'abroad' : undefined;
  if (text.toLowerCase().includes(country.trim().toLowerCase())) return 'home';
  return us || ABROAD.test(text) ? 'abroad' : undefined;
}

/** Sentences that say a job is not (fully) remote, whatever its label says. */
const OFFICE =
  /\b((\d|one|two|three|four|five)(\s?(-|–|to)\s?\d)?\+? days? (a|per|each|every|\/) ?week (in|at|from|on)[- ]?(the |our |an? |site)?(\w+ ){0,2}(office|site|hq)|(in|from) (the |our )?office,? (at least |for )?(\d|two|three|four|five)|(?<!not an? |or )(hybrid|on-?site|in-?office|in-?person) (role|position|job|schedule)|this (role|position|job) is (an? )?(hybrid|on-?site|in-?office|in-?person)|not (a )?(fully )?remote|remote work is not|no remote)\b/i;
const MUST_LIVE = /\b(?:must (?:be|live|reside)|(?:only )?(?:open|available) (?:only )?to (?:candidates|applicants|people)|you (?:are|live|reside)|candidates must be)\s+(?:\w+\s+){0,3}?(?:in|from|within)\s+([^.\n;]{3,70})/i;

export type Place = 'remote' | 'abroad' | 'no';

/** Is the job remote, and may someone in this country do it? */
export function placeOf(j: Pick<Job, 'location' | 'remote' | 'description'>, country = ''): Place {
  const loc = j.location ?? '';
  if (/\b(hybrid|on-?site|in-?office)\b/i.test(loc)) return 'no';
  if (!j.remote && !/\bremote\b/i.test(loc) && !WORLD.test(loc)) return 'no';
  if (OFFICE.test(j.description ?? '')) return 'no';
  const limit = j.description?.match(MUST_LIVE)?.[1];
  // What the text says about where people must live beats the label.
  return ((limit && area(limit, country)) ?? area(loc, country)) === 'abroad' ? 'abroad' : 'remote';
}

const has = (hay: string, needles: string[]) => needles.some((n) => new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(hay.toLowerCase()));
const words = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export type Rules = Pick<Settings, 'target' | 'titleInclude' | 'titleExclude' | 'country'>;
export interface Misfit {
  tag: 'Other role' | 'Not remote' | 'Other country';
  why: string;
}

/** Why a job is not one this person is looking for: the title, or where it can be done. Nothing when it is. */
export function misfit(j: Pick<Job, 'title' | 'location' | 'remote' | 'description' | 'score'>, s: Rules): Misfit | undefined {
  const out = words(s.titleExclude).find((x) => has(j.title, [x]));
  if (out) return { tag: 'Other role', why: `the title contains "${out}", which you skip` };
  if (!titleFits(j.title, s.target) && !has(j.title, words(s.titleInclude))) return { tag: 'Other role', why: `the title is not a ${TARGETS[s.target || 'both'].label} one` };
  const place = placeOf(j, s.country);
  if (place === 'no') return { tag: 'Not remote', why: 'the job is not fully remote, or does not say that it is' };
  if (place === 'abroad' && j.score !== undefined && j.score < ABROAD_FIT) return { tag: 'Other country', why: `remote, but only from another country, and the fit is below ${ABROAD_FIT}` };
  return undefined;
}
