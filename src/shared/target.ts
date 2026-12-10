import type { Job, Settings } from './types';

/** What a person is going for. It decides which titles are kept and what a resume puts first. */
export const TARGETS = {
  fullstack: { label: 'Full-stack', about: 'full-stack software engineering' },
  ai: { label: 'AI engineer', about: 'AI engineering (LLM and machine learning applications)' },
  both: { label: 'Full-stack + AI', about: 'full-stack software engineering and AI engineering' },
} as const;
export type Target = keyof typeof TARGETS;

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
  /\b(canada|ontario|toronto|vancouver|montreal|mexico|brazil|argentina|colombia|chile|peru|latam|latin america|south america|united kingdom|uk|england|scotland|ireland|london|dublin|europe|eu|emea|eea|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|italy|netherlands|amsterdam|belgium|switzerland|zurich|austria|poland|warsaw|krakow|czechia|czech republic|prague|romania|bulgaria|serbia|croatia|hungary|ukraine|estonia|latvia|lithuania|greece|turkey|sweden|stockholm|norway|denmark|copenhagen|finland|israel|tel aviv|uae|dubai|saudi arabia|egypt|nigeria|kenya|south africa|africa|india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|pakistan|bangladesh|sri lanka|apac|asia|singapore|philippines|manila|vietnam|thailand|indonesia|malaysia|japan|tokyo|korea|china|hong kong|taiwan|australia|sydney|melbourne|new zealand|brasil|s[aã]o paulo|rio de janeiro|buenos aires|bogot[aá]|medell[ií]n|uruguay|montevideo|costa rica|guatemala|panama|ecuador|venezuela|dominican republic|cdmx|mexico city|guadalajara|monterrey|calgary|ottawa|quebec|british columbia|alberta|edinburgh|glasgow|belfast|cork|galway|hamburg|frankfurt|cologne|stuttgart|vienna|brussels|rotterdam|utrecht|the hague|lyon|milan|porto|oslo|helsinki|gothenburg|tallinn|riga|vilnius|bucharest|sofia|belgrade|zagreb|budapest|slovakia|slovenia|bosnia|albania|moldova|cyprus|malta|luxembourg|iceland|kyiv|kiev|belarus|armenia|istanbul|morocco|tunisia|cairo|lagos|ghana|qatar|doha|abu dhabi|riyadh|bahrain|chennai|noida|gurgaon|gurugram|kolkata|karachi|lahore|islamabad|dhaka|colombo|nepal|jakarta|kuala lumpur|bangkok|ho chi minh|hanoi|seoul|shanghai|beijing|shenzhen|taipei|auckland|wellington|brisbane)(?![a-z0-9])/i;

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

/** A place label that says the job is not remote. */
const OFFICE_PLACE = /\b(hybrid|on-?site|in-?office)\b/i;

// Wordings that mention remote work without promising it. They are taken out before looking for a promise.
// The last two are lists: "remote, hybrid or on-site", "hybrid, remote or in-office".
const HALF_REMOTE =
  /\bremote[- ](friendly|eligible|optional|flexible)\b|\b(hybrid|on[- ]?site|in[- ]?person|office)[- ]?(or|and|\/|&)[- ]?(fully |100% )?remote\b|\bremote[- ]?(or|and|\/|&)[- ]?(hybrid|on[- ]?site|in[- ]?office|in[- ]?person|office)\b|\b(hybrid|on[- ]?site|in[- ]?office|in[- ]?person), ?((or|and) )?(fully |100% )?remote\b|\bremote, ?((or|and) )?(hybrid|on[- ]?site|in[- ]?office|in[- ]?person)\b/gi;
const NAMED_PLACE = `(?:${US.source}|${ABROAD.source})`;
const FULLY_REMOTE = `(?:fully|100%|completely|entirely)[- ]remote`;
const FROM_ANYWHERE = `work(?:ing|s)? (?:remotely )?from anywhere`;
const REMOTE_SAID = new RegExp(
  [
    `(?<![a-z\\d])${FULLY_REMOTE}\\b`,
    `\\bremote[- ]first\\b`,
    // "this is a remote role", "this is a full-time, remote position", "this is a remote, full-time position"
    `\\bthis is an? ([\\w-]+,? ){0,2}remote,? ([\\w-]+,? ){0,2}(role|position|job|opportunity)\\b`,
    `\\b(this|the) (role|position|job|opportunity) is (an? )?remote\\b`,
    // Not the perk of a few weeks a year away from the office: "work from anywhere for 4 weeks", "4 weeks of work from anywhere", "our work from anywhere policy".
    `(?<!\\b(?:weeks?|days?|months?)(?: (?:a|per|each) year)? (?:of |to )?)\\b${FROM_ANYWHERE}\\b(?! \\(?(?:for |up to |\\d|weeks?\\b|days?\\b|months?\\b|polic|program|benefit|perk|allowance))`,
    `\\bremote,? ((with)?in|across|throughout|(from )?anywhere in) (the )?${NAMED_PLACE}`,
    // "Remote (US)", "Remote - United States", "Remote, Canada"
    `\\bremote ?(\\(|[-–—,:] ?)(the )?${NAMED_PLACE}`,
  ].join('|'),
  'i',
);
// A promise the same sentence takes back: "this is not a 100% remote role", "cannot be fully remote", "we aren't remote-first", "no longer fully remote", "non-remote".
// The "not" and the promise must be close and in one part of the sentence, so "we don't have an office and are fully remote" still counts.
const REMOTE_DENIED = new RegExp(
  [
    `(?:\\b(?:not(?! only| just)|never|cannot|unable|unlike|rather than|instead of)|n't)\\b(?:(?! (?:and|but|so|since|because|-) )[^.!?;:,()\\n–—]){0,25}?(?<![a-z\\d])(?:${FULLY_REMOTE}|remote[- ]first|${FROM_ANYWHERE})\\b`,
    `\\bno (?:longer )?${FULLY_REMOTE}\\b`,
    `\\bnon[- ]?remote\\b`,
  ].join('|'),
  'i',
);

/**
 * Does a posting's own text say the job is done remotely? Strong statements only: "fully remote", "100% remote", "remote-first company",
 * "this is a remote role", "work from anywhere", "remote within the United States", "Remote (US)".
 * "remote-friendly", "hybrid or remote" and "remote work is not" do not count.
 */
export function saysRemote(text: string): boolean {
  // Postings are written with curly apostrophes and non-breaking spaces ("isn’t a fully remote role"); the patterns use the plain ones.
  const plain = text.replace(/[\u00a0\u202f]/g, ' ').replace(/[\u2018\u2019]|&(#8217|#x2019|rsquo);/gi, "'");
  if (OFFICE.test(plain) || REMOTE_DENIED.test(plain)) return false;
  return REMOTE_SAID.test(plain.replace(HALF_REMOTE, ' '));
}

export type Place = 'remote' | 'abroad' | 'no';

/** Does a place label name only somewhere outside the person's country ("Brazil - Remote", "London, UK")? False when it names no place. */
export const abroadPlace = (location: string | undefined, country = ''): boolean => area(location ?? '', country) === 'abroad';

/** Is the job remote, and may someone in this country do it? */
export function placeOf(j: Pick<Job, 'location' | 'remote' | 'description'>, country = ''): Place {
  const loc = j.location ?? '';
  if (OFFICE_PLACE.test(loc)) return 'no';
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

/** Why the title alone rules a job out. misfit() uses this for its title step. */
export function titleMisfit(title: string, s: Rules): Misfit | undefined {
  const out = words(s.titleExclude).find((x) => has(title, [x]));
  if (out) return { tag: 'Other role', why: `the title contains "${out}", which you skip` };
  if (!titleFits(title, s.target) && !has(title, words(s.titleInclude))) return { tag: 'Other role', why: `the title is not a ${TARGETS[s.target || 'both'].label} one` };
  return undefined;
}

/** First look at a posting whose text is not known yet: the title is right, nothing says it is on site or hybrid, and its place is not only in another country. */
export function mayFit(p: Pick<Job, 'title' | 'location' | 'remote'>, s: Rules): boolean {
  return !titleMisfit(p.title, s) && p.remote !== false && !OFFICE_PLACE.test(p.location ?? '') && !abroadPlace(p.location, s.country);
}

/** Why a job is not one this person is looking for: the title, or where it can be done. Nothing when it is. */
export function misfit(j: Pick<Job, 'title' | 'location' | 'remote' | 'description' | 'score'>, s: Rules): Misfit | undefined {
  const title = titleMisfit(j.title, s);
  if (title) return title;
  const place = placeOf(j, s.country);
  if (place === 'no') return { tag: 'Not remote', why: 'the job is not fully remote, or does not say that it is' };
  // Only remote jobs open to people in the person's own country: one for another country is left out however well it fits.
  if (place === 'abroad') return { tag: 'Other country', why: 'remote, but only for people in another country' };
  return undefined;
}
