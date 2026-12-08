import { STATES } from './target';

/** One choice in a select box, with the other wordings forms use for the same answer. */
export interface Choice {
  value: string;
  label?: string;
  /** Tested against a form's option in lower case without punctuation. */
  also?: RegExp;
}
const plain = (...values: string[]): Choice[] => values.map((value) => ({ value }));

export const GENDER: Choice[] = [
  { value: 'Male', also: /^(?!.*\btrans)(?=.*\b(male|man)\b)/ },
  { value: 'Female', also: /^(?!.*\btrans)(?=.*\b(female|woman)\b)/ },
  { value: 'Non-binary', also: /\bnon ?binary\b|\bnon ?conforming\b|\bgenderqueer\b/ },
];
export const PRONOUNS: Choice[] = [
  { value: 'He/him', also: /^he him\b/ },
  { value: 'She/her', also: /^she her\b/ },
  { value: 'They/them', also: /^they them\b/ },
];
export const RACE: Choice[] = [
  { value: 'Asian', also: /\basian\b/ },
  { value: 'Black or African American', also: /\bblack\b|\bafrican american\b/ },
  { value: 'Hispanic or Latino', also: /^(?!.*\bnot (of )?hispanic)(?=.*\b(hispanic|latin[oax])\b)/ },
  { value: 'White', also: /^white\b|\bcaucasian\b/ },
  { value: 'Middle Eastern or North African', also: /^(?!white)(?=.*(middle eastern|north african))/ },
  { value: 'American Indian or Alaska Native', also: /american indian|alaskan? native|native american|\bindigenous\b/ },
  { value: 'Native Hawaiian or Pacific Islander', also: /pacific islander|native hawaiian/ },
  { value: 'Two or more races', also: /\btwo or more\b|\bmulti ?racial\b|\bmixed\b/ },
];
export const HISPANIC: Choice[] = [
  { value: 'No', also: /^no\b|\bnot\b.*\b(hispanic|latin[oax])\b/ },
  { value: 'Yes', also: /^yes\b|^(?!.*\bnot?\b)(?=.*\b(hispanic|latin[oax])\b)/ },
];
export const VETERAN: Choice[] = [
  { value: 'I am not a protected veteran', also: /^(no|not|i am not|i'm not)\b/ },
  { value: 'I am a protected veteran', also: /^yes\b|^(?!.*\bnot\b)(?=.*\bveteran\b)/ },
  { value: 'I am a veteran, but not a protected veteran', also: /\bveteran\b.*\bnot\b.*\bprotected\b/ },
];
export const DISABILITY: Choice[] = [
  { value: 'No, I do not have a disability', also: /^no\b|\b(do not|don't) have\b/ },
  { value: 'Yes, I have a disability', also: /^yes\b|^i have\b/ },
];
export const AUTHORIZATION: Choice[] = [
  { value: 'U.S. citizen', also: /^(?!.*\b(not|non)\b)(?=.*\bcitizen\b)/ },
  { value: 'Green card holder (permanent resident)', also: /\bpermanent resident\b|\bgreen card\b/ },
  { value: 'H-1B visa', also: /\bh ?1 ?b\b/ },
  { value: 'F-1 visa (OPT)', also: /\bopt\b/ },
  { value: 'F-1 visa (CPT)', also: /\bcpt\b/ },
  { value: 'TN visa', also: /\btn\b/ },
  { value: 'O-1 visa', also: /\bo ?1\b/ },
  { value: 'Employment authorization document (EAD)', also: /\bead\b|\bemployment authori[sz]ation (document|card)\b/ },
];
const DEGREES: [RegExp, string[]][] = [
  [/\bhigh school\b|\bsecondary\b|\bged\b/, ['High school diploma']],
  [/\bassociates?\b/, ['Associate degree']],
  [/\bbachelors?\b|\bbachelor's\b|\bb ?(s|sc|a|eng|tech)\b/, ['Bachelor of Science', 'Bachelor of Arts', 'Bachelor of Engineering']],
  [/\bmba\b|\bbusiness administration\b/, ['MBA']],
  [/\bmasters?\b|\bmaster's\b|\bm ?(s|sc|a|eng)\b/, ['Master of Science', 'Master of Arts', 'Master of Engineering']],
  [/\bph ?d\b|\bdoctor(ate|al)?\b/, ['PhD']],
];
export const DEGREE: Choice[] = DEGREES.flatMap(([also, values]) => values.map((value) => ({ value, also })));
export const STATE: Choice[] = STATES.map(([code, name]) => ({ value: code, label: name, also: new RegExp(`^(${code}|${name})$`, 'i') }));

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const CODES =
  'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW';
export const COUNTRY: Choice[] = [
  { value: 'United States', also: /^(us|usa|u s a?|america|united states( of america)?( us| usa)?)$/ },
  ...CODES.split(' ').map((c) => ({ value: regions.of(c)! })).sort((a, b) => a.value.localeCompare(b.value)),
];

export const TIMEZONE = plain('US Eastern (UTC-5)', 'US Central (UTC-6)', 'US Mountain (UTC-7)', 'US Arizona (UTC-7, no summer time)', 'US Pacific (UTC-8)', 'US Alaska (UTC-9)', 'US Hawaii (UTC-10)', 'Brazil (UTC-3)', 'UK and Ireland (UTC+0)', 'Central Europe (UTC+1)', 'Eastern Europe (UTC+2)', 'Gulf (UTC+4)', 'Pakistan (UTC+5)', 'India (UTC+5:30)', 'China and Singapore (UTC+8)', 'Japan and Korea (UTC+9)', 'Eastern Australia (UTC+10)');
export const CURRENCY = plain('USD', 'CAD', 'EUR', 'GBP', 'CHF', 'AUD', 'NZD', 'SGD', 'INR', 'JPY', 'BRL', 'MXN', 'PLN', 'SEK', 'AED');
export const SENIORITY = plain('Intern', 'Junior', 'Mid', 'Senior', 'Staff', 'Principal', 'Manager');
export const NOTICE: Choice[] = [{ value: 'None, available immediately', also: /\b(immediate(ly)?|none|no notice)\b/ }, ...plain('1 week', '2 weeks', '3 weeks', '1 month', '2 months', '3 months')];
export const START: Choice[] = [{ value: 'Immediately', also: /\b(immediate(ly)?|right away|asap)\b/ }, ...plain('1 week after an offer', '2 weeks after an offer', '3 weeks after an offer', '1 month after an offer', '2 months after an offer')];
export const EMPLOYMENT = ['Full-time', 'Contract', 'Part-time', 'Internship'];
export const TONE: Choice[] = [
  { value: 'direct, warm, specific, under 110 words, no buzzwords, no flattery', label: 'Direct and warm' },
  { value: 'very short, under 60 words, one concrete proof point and one question, no buzzwords, no flattery', label: 'Very short' },
  { value: 'relaxed and conversational, specific, under 100 words, no buzzwords, no flattery', label: 'Relaxed' },
  { value: 'formal and respectful, specific, under 120 words, no buzzwords, no flattery', label: 'Formal' },
];

/** Which list answers which kind of form question (the rule names in classify.ts). */
const FOR_RULE: Record<string, Choice[]> = {
  'eeo:gender': GENDER,
  'eeo:race': RACE,
  'eeo:hispanic': HISPANIC,
  'eeo:veteran': VETERAN,
  'eeo:disability': DISABILITY,
  pronouns: PRONOUNS,
  'authorization detail': AUTHORIZATION,
  degree: DEGREE,
  state: STATE,
  country: COUNTRY,
  'notice period': NOTICE,
  'start date': START,
};

/** The other wordings for a profile answer, also when it was typed by hand ("B.Sc." counts as a bachelor's). Both in lower case without punctuation. */
export function wordings(rule: string | undefined, value: string, clean: (s: string) => string): RegExp | undefined {
  const list = rule ? FOR_RULE[rule] : undefined;
  const v = clean(value);
  return (list?.find((c) => clean(c.value) === v) ?? list?.find((c) => c.also?.test(v)))?.also;
}
