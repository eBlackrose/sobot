import { autoSite, dupKey, fillable, formSiteName, looseKey } from './ats';
import { firmKey, firmNote, sentNote, type Ledger } from './ledger';
import { DEFAULT_SETTINGS } from './settings';
import { misfit, type Misfit, type Rules } from './target';
import type { CompanyInfo, Job, JobStatus, Settings } from './types';

/** The most people a size text allows: "11-50 employees" -> 50, "1,001-5,000" -> 5000, "10001+" -> 10002. */
export function sizeMax(size: string | undefined): number | undefined {
  const nums = ((size ?? '').replace(/(\d),(\d)/g, '$1$2').match(/\d+/g) ?? []).map(Number);
  if (!nums.length) return undefined;
  const top = Math.max(...nums);
  return /\d\s*\+|over|more than/i.test(size!) ? top + 1 : top;
}

const year = (v: unknown, now = new Date().getFullYear()) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1800 && n <= now ? n : undefined;
};

/** Company facts written as one line of text ("Early Stage · 11-50 employees · $2.2M raised · founded 2017"), as older versions stored them. */
export function infoFromText(text: string | undefined): CompanyInfo {
  const out: CompanyInfo = {};
  for (const part of (text ?? '').split(/\s+·\s+/).map((p) => p.trim())) {
    const founded = part.match(/^founded (\d{4})$/i);
    if (founded) out.founded = year(founded[1]);
    else if (/raised$/i.test(part)) out.funding = part.replace(/\s*raised$/i, '');
    else if (/^[\d,]+\s*(-|–|\+|to)?\s*[\d,]*\+?\s*(employees|people)$/i.test(part)) out.size = part.replace(/\s*(employees|people)$/i, '');
    else if (/^H-1B sponsor$/i.test(part)) out.sponsorsVisa = true;
    else if (/^(pre-?seed|seed|series [a-k]|early stage|growth stage|late stage|public company|public|acquired|bootstrapped|ipo)$/i.test(part)) out.stage = part;
  }
  return out;
}

const STAGE = '(pre-?seed|seed|series [a-h])';
const STAGE_OF = new RegExp(`\\b${STAGE}[- ](?:stage|round|funded|backed|startup|company|funding|financing)\\b(?! (?:startups|companies|founders|businesses|clients|customers))`, 'i');
const STAGE_AFTER = new RegExp(`\\b(?:raised|closed|completed|announced)\\b[^.\\n]{0,80}?\\b${STAGE}\\b`, 'i');
const ABOUT = '(?:about |around |roughly |approximately |over |nearly |~)?';
const SIZES = [
  new RegExp(`\\bwe(?:'re|’re| are) (?:now |currently )?a (?:[\\w-]+,? ){0,3}?(?:team|company|startup) of ${ABOUT}(\\d{1,5})\\b`, 'i'),
  new RegExp(`\\bwe(?:'re|’re| are) (?:now |currently )?${ABOUT}(\\d{1,5}) (?:people|employees)\\b`, 'i'),
  new RegExp(`\\b(?:company|startup) of ${ABOUT}(\\d{1,5}) (?:people|employees)\\b`, 'i'),
  /\b(\d{1,5})[- ]person (?:company|startup)\b/i,
];
const said = new Map<string, CompanyInfo>();

/**
 * What a posting says about its own company in plain words: "we're a seed-stage startup", "raised a $12M Series A",
 * "we are a team of 14", "founded in 2023". Only wordings a company uses about itself are read: "companies with 500+
 * employees" is about its customers, and "a team of 8" may be one team of a large firm.
 */
export function signsIn(text: string | undefined): CompanyInfo {
  if (!text) return {};
  const known = said.get(text);
  if (known) return known;
  const t = text.slice(0, 30_000);
  const out: CompanyInfo = {};
  // "Our customers raised their Series B" is about somebody else.
  const after = STAGE_AFTER.exec(t);
  const own = after && !/\b(customers?|clients?|portfolio|they|their)\b/i.test(t.slice(Math.max(0, after.index - 40), after.index + after[0].length)) ? after : null;
  const stage = (STAGE_OF.exec(t) ?? own)?.[1].toLowerCase();
  if (stage) out.stage = stage.startsWith('series') ? `Series ${stage.slice(-1).toUpperCase()}` : stage === 'seed' ? 'Seed' : 'Pre-seed';
  else if (/\bearly[- ]stage (?:startup|company)\b/i.test(t)) out.stage = 'Early Stage';
  for (const re of SIZES) {
    const n = Number(re.exec(t)?.[1]);
    if (n > 0) {
      out.size = String(n);
      break;
    }
  }
  const founded = year(/\bfounded in (\d{4})\b/i.exec(t)?.[1]);
  if (founded) out.founded = founded;
  if (said.size > 5000) said.clear();
  said.set(text, out);
  return out;
}

/** What is known about a job's company: what was saved or typed first, then what the AI read from the posting, then what the posting says in plain words. */
export function companyInfo(j: Pick<Job, 'companyInfo' | 'notes' | 'analysis'> & Partial<Pick<Job, 'description'>>): CompanyInfo {
  const text = signsIn(j.description);
  const old = infoFromText(j.notes);
  const own = j.companyInfo ?? {};
  const a = j.analysis;
  return {
    ...own,
    stage: own.stage || old.stage || a?.companyStage || text.stage || undefined,
    size: own.size || old.size || a?.companySize || text.size || undefined,
    founded: year(own.founded) ?? old.founded ?? year(a?.companyFounded) ?? text.founded,
    funding: own.funding || old.funding,
    sponsorsVisa: own.sponsorsVisa ?? old.sponsorsVisa,
  };
}

/** The same facts as one line for the AI. */
export const infoLine = (c: CompanyInfo) => [c.stage, c.size && `${c.size} people`, c.funding && `${c.funding} raised`, c.founded && `founded ${c.founded}`].filter(Boolean).join(' · ');

export interface Verdict {
  kind: 'yes' | 'no' | 'unknown';
  why: string;
  /** What to call a "no" that is not about the company's size or age. */
  tag?: 'Agency' | Misfit['tag'];
}

/** Staffing firms, recruiters and sites that repost other companies' jobs under their own name. */
const AGENCIES =
  /^(robert half|teksystems|insight global|randstad( digital)?|adecco|kforce|apex systems|motion recruitment|jobot|cybercoders|aerotek|collabera|hays|michael page|manpower(group)?|kelly( services)?|beacon hill|modis|akkodis|experis|the judge group|judge group|mastech( digital)?|diverse lynx|dice|jobs via dice|lensa|jobgether|crossover|toptal|turing|andela|bairesdev|braintrust|micro1|mindrift|harnham|nigel frank( international)?|tek ?ninjas|compunnel|infojini|vaco|addison group|brooksource|eliassen group|yoh|actalent|russell tobin|talentify|recruiting from scratch|hire ?digital|upwork|remote ?hunter)$/i;
const AGENCY_NAME = /\b(staffing|recruiting|recruitment|recruiters?|headhunters?|executive search|talent (solutions|partners|group|agency|network)|search (group|partners)|workforce solutions)\b/i;
const AGENCY_TEXT = /\b(our client|one of our clients|on behalf of (our|a|the) client|client of ours|corp[- ]to[- ]corp|c2c)\b/i;

/** Why a job looks like it comes from a staffing agency, or nothing when it does not. */
export function agencyReason(j: Pick<Job, 'company' | 'description' | 'companyInfo'>): string | undefined {
  const name = j.company.trim().replace(/,? (inc|llc|ltd|corp|co)\.?$/i, '');
  if (j.companyInfo?.agency) return `${j.company} is listed as a staffing agency`;
  if (AGENCIES.test(name) || AGENCY_NAME.test(name)) return `${j.company} is a staffing or recruiting firm`;
  const said = j.description?.match(AGENCY_TEXT)?.[0];
  return said ? `the posting says "${said.toLowerCase()}", which is how staffing agencies write` : undefined;
}

/**
 * Is this company a startup by the person's own limits? "No" needs one known
 * fact over a limit; "yes" needs both size and founding year, or a company that
 * is known to be at an early stage (pre-seed, seed, Series A), so nothing is
 * assumed about a company we know too little about.
 */
const EARLY = /^(pre-?seed|seed|series a|early stage)$/i;
export function startupVerdict(c: CompanyInfo, s: Pick<Settings, 'startupMaxSize' | 'startupMaxAge'>, thisYear = new Date().getFullYear()): Verdict {
  const people = sizeMax(c.size);
  const age = c.founded ? thisYear - c.founded : undefined;
  const over: string[] = [];
  if (people !== undefined && people > s.startupMaxSize) over.push(`${c.size} people (your limit is ${s.startupMaxSize})`);
  if (age !== undefined && age > s.startupMaxAge) over.push(`founded ${c.founded} (your limit is ${s.startupMaxAge} years)`);
  if (over.length) return { kind: 'no', why: over.join(', ') };
  const missing = [people === undefined && 'company size', age === undefined && 'founding year'].filter(Boolean);
  if (missing.length && EARLY.test((c.stage ?? '').trim())) return { kind: 'yes', why: [`${c.stage!.trim()} company`, c.size && `${c.size} people`, c.founded && `founded ${c.founded}`].filter(Boolean).join(', ') };
  if (missing.length) return { kind: 'unknown', why: `${missing.join(' and ')} not known` };
  return { kind: 'yes', why: `${c.size} people, founded ${c.founded}` };
}

/**
 * The verdict for a job. An agency posting is never a startup job, whatever is
 * known about the firm, and a job with another kind of title or that is not
 * remote is out whatever the company. A job added by hand was chosen by the
 * person, so its title and place are not questioned.
 */
export function jobVerdict(j: Pick<Job, 'source' | 'title' | 'location' | 'remote' | 'score' | 'company' | 'description' | 'companyInfo' | 'notes' | 'analysis'>, s: Pick<Settings, 'startupMaxSize' | 'startupMaxAge'> & Rules, thisYear?: number): Verdict {
  const agency = agencyReason(j);
  if (agency) return { kind: 'no', why: agency, tag: 'Agency' };
  const not = j.source === 'manual' ? undefined : misfit(j, s);
  return not ? { kind: 'no', ...not } : startupVerdict(companyInfo(j), s, thisYear);
}

/** What the autopilot rules read from a job and from the settings. The feed's fields are optional, so a job from before the feed reads as it always did. */
type AutoJob = Pick<Job, 'applyUrl' | 'score'> & Partial<Pick<Job, 'source' | 'companyInfo' | 'closedAt' | 'backlog' | 'postedAt' | 'id' | 'keys' | 'dupKey' | 'profileId' | 'company' | 'title'>>;
type AutoRules = Pick<Settings, 'autoApplyUnknown' | 'minScore'> & Partial<Pick<Settings, 'autoApplyBoardsUnder' | 'feedMaxAgeDays' | 'applyPerCompanyDays'>>;

/**
 * May autopilot queue this job without asking? Only a new job with a form Sobot
 * fills by itself, a good enough fit, and a company that is a startup, or
 * (when the person allows it) one nothing is known against. With the applied ledger (`led`): never an opening Submit was already
 * pressed for, and one job per company in the days the person set.
 */
export function autoApply(j: AutoJob & Pick<Job, 'status'>, v: Verdict, s: AutoRules, now = Date.now(), led?: Ledger): boolean {
  return j.status === 'new' && !whyNotAuto(j, v, s, now, led);
}

const DAY = 86_400_000;

/**
 * Who does what on a job's application form. `auto`: Sobot fills and may submit. `help`: Sobot fills, the person submits
 * (a job system whose form no test has gone through yet). `self`: Sobot has no filler there, or no link to a form: the person applies on the site.
 */
export type ApplyWay = 'auto' | 'help' | 'self';
export const applyWay = (j: Pick<Job, 'applyUrl'>): ApplyWay => (autoSite(j.applyUrl) ? 'auto' : fillable(j.applyUrl) ? 'help' : 'self');

/** The tag a job that is not `auto` gets in the list, with what it means. */
export const WAY_TAG: Record<Exclude<ApplyWay, 'auto'>, { label: string; title: string }> = {
  help: { label: 'You press Submit', title: 'Sobot fills this form and leaves the Submit button to you: it does not submit on this site by itself yet.' },
  self: { label: 'Apply yourself', title: 'Sobot cannot fill the form on this site. Open the posting, apply there, then mark the job as applied.' },
};

/** The three ways as choices of a filter, in the order of how much Sobot does. */
export const WAY_CHOICE: Record<ApplyWay, string> = { auto: 'Sobot applies', help: WAY_TAG.help.label, self: WAY_TAG.self.label };

/**
 * Why Sobot must not press Submit by itself on the form at this address, or nothing when it may: only on a job system whose form a test
 * has gone through to the end (`auto` in kinds.ts). A person's own press is never held back by this.
 */
export function leftToPerson(url: string | undefined): string | undefined {
  if (autoSite(url)) return undefined;
  const name = formSiteName(url);
  return `${name ? `Sobot does not submit ${name} forms by itself yet` : 'Sobot does not submit forms on this site by itself'}. Check the answers and press Submit on the page.`;
}

/** What keeps autopilot from a job whatever its fit score is or will be. */
function barred(j: AutoJob, v: Verdict, s: AutoRules, now: number, led?: Ledger): string | undefined {
  if (j.closedAt) return 'the company took this posting down';
  const sent = led?.sent(j);
  if (sent) return sentNote(sent);
  if (v.kind === 'no') return v.why || 'it breaks one of your rules';
  if (!j.applyUrl) return 'no application link';
  // A job read from a job site's feed is applied to on that site, through its link, as those sites ask.
  if (j.source === 'site') return 'it was found on a job site: open the posting there and apply yourself';
  if (!fillable(j.applyUrl)) {
    let site = 'its site';
    try {
      site = new URL(j.applyUrl).hostname.split('.').slice(-2).join('.');
    } catch {
      /* keep the general word */
    }
    return `the form is on ${site}, which Sobot cannot fill`;
  }
  if (!autoSite(j.applyUrl)) return `the form is on ${formSiteName(j.applyUrl)}, where Sobot fills the form and leaves Submit to you`;
  if (v.kind === 'unknown') {
    // Nobody chose a company from the public list, so "apply when size is unknown" does not cover it. It has its own setting: a small board is a small company.
    if (j.source === 'board') {
      const under = s.autoApplyBoardsUnder ?? 0;
      if (!(under > 0 && (j.companyInfo?.openJobs ?? Infinity) <= under)) return 'the company came from the public list and its size is not known';
    } else if (!s.autoApplyUnknown) return v.why || 'too little is known about the company';
  }
  // A posting that was already open when its board was first read is only as fresh as its own date.
  const days = s.feedMaxAgeDays ?? DEFAULT_SETTINGS.feedMaxAgeDays;
  if ((j.source === 'watchlist' || j.source === 'board') && j.backlog && j.postedAt !== undefined && now - j.postedAt > days * DAY) return `the posting is more than ${days} ${days === 1 ? 'day' : 'days'} old`;
  const perFirm = s.applyPerCompanyDays ?? 0;
  const firm = led?.firm(j, now, perFirm);
  if (firm) return firmNote(firm, perFirm);
  return undefined;
}

/** Why autopilot leaves a new job for the person, in words for the Jobs page. Nothing when it would queue it. */
export function whyNotAuto(j: AutoJob, v: Verdict, s: AutoRules, now = Date.now(), led?: Ledger): string | undefined {
  const why = barred(j, v, s, now, led);
  if (why) return why;
  if (j.score === undefined) return 'no fit score yet';
  if (j.score < s.minScore) return `fit ${j.score} is under your minimum of ${s.minScore}`;
  return undefined;
}

/** Statuses that mean an opening was acted on: queued, being applied to, waiting for the person, applied, answered or failed. */
const TAKEN: JobStatus[] = ['queued', 'applying', 'needs_review', 'applied', 'failed', 'interview', 'rejected', 'offer'];

/** The opening a row belongs to: its stored key, or the same key worked out for a row saved before the key existed. */
const openingOf = (j: Pick<Job, 'profileId' | 'company' | 'title' | 'dupKey'>) => j.dupKey || dupKey(j.profileId, j.company, j.title);

/** A job of the same opening (same dupKey, another row) that is already queued, being applied to, waiting for the person, applied, answered or failed. Autopilot must not queue a job that has one. */
export function twinTaken(j: Pick<Job, 'id' | 'profileId' | 'company' | 'title' | 'dupKey'>, all: Job[]): Job | undefined {
  const opening = openingOf(j);
  return all.find((x) => x.id !== j.id && TAKEN.includes(x.status) && openingOf(x) === opening);
}

/** `pass` without jobs that have a taken twin, and with one job per opening (the first in the given order). */
export function withoutTwins(pass: Job[], all: Job[]): Job[] {
  // The rows that were acted on, by opening, worked out once: comparing every job with every such row takes seconds on a long list.
  const taken = new Map<string, Job[]>();
  for (const x of all) {
    if (!TAKEN.includes(x.status)) continue;
    const opening = openingOf(x);
    const rows = taken.get(opening);
    if (rows) rows.push(x);
    else taken.set(opening, [x]);
  }
  const seen = new Set<string>();
  return pass.filter((j) => {
    const opening = openingOf(j);
    if (seen.has(opening) || taken.get(opening)?.some((x) => x.id !== j.id)) return false;
    seen.add(opening);
    return true;
  });
}

/**
 * `pass` with one job per company (the first in the given order) and none at a company that already has a job queued or being applied to.
 * `days` is the person's setting; 0 switches the rule off. Whether a company had an application lately is the ledger's part, in `autoApply`.
 */
export function onePerFirm(pass: Job[], all: Job[], days: number): Job[] {
  if (!(days > 0)) return pass;
  const firmOf = (j: Job) => firmKey(j.profileId, j.company);
  const busy = new Set(all.filter((x) => x.status === 'queued' || x.status === 'applying').map(firmOf));
  return pass.filter((j) => {
    const f = firmOf(j);
    if (busy.has(f)) return false;
    busy.add(f);
    return true;
  });
}

/**
 * The order in which unscored jobs get their fit score. First the ones autopilot would queue once scored, newest first;
 * then other jobs that pass the rules and were posted (or, without a date, found) within maxAgeDays, newest first.
 * Left out: not 'new', already scored, from Jobright (it brings its own score), closed, scoreTries >= 3, verdict 'no'.
 */
export function scoreOrder(jobs: Job[], s: Settings, now = Date.now(), led?: Ledger): Job[] {
  const at = (j: Job) => j.postedAt ?? j.discoveredAt;
  // A posting without a date that was already open when its board was first read is of unknown age: when it was found says nothing, so it goes last.
  const fresh = (j: Job) => j.postedAt ?? (j.backlog ? 0 : j.discoveredAt);
  const year = new Date(now).getFullYear();
  const open = jobs
    .filter((j) => j.status === 'new' && j.score === undefined && j.source !== 'jobright' && !j.closedAt && (j.scoreTries ?? 0) < 3)
    .map((j) => ({ j, v: jobVerdict(j, s, year) }))
    .filter((x) => x.v.kind !== 'no')
    .sort((a, b) => fresh(b.j) - fresh(a.j));
  // One job per opening and none whose twin was acted on: autopilot would not queue those either.
  const first = withoutTwins(open.filter((x) => !barred(x.j, x.v, s, now, led)).map((x) => x.j), jobs);
  const chosen = new Set(first);
  const rest = open.map((x) => x.j).filter((j) => !chosen.has(j) && now - at(j) <= s.feedMaxAgeDays * DAY);
  return [...first, ...rest];
}

/**
 * Which job to apply to first: the best fit, with a head start for a fresh
 * posting. The first applicants are the ones who get read, so a job posted
 * today goes before a slightly better match that has been open for a week.
 */
export function applyRank(j: Pick<Job, 'score' | 'postedAt'>, now = Date.now()): number {
  const hours = j.postedAt ? (now - j.postedAt) / 3_600_000 : Infinity;
  return (j.score ?? 0) + (hours < 24 ? 10 : hours < 72 ? 5 : 0);
}

export const VIEWS = ['new', 'queued', 'review', 'applied', 'interview', 'closed', 'other', 'all'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<View, string> = { new: 'New', queued: 'Queued', review: 'Needs you', applied: 'Applied', interview: 'Interviews', closed: 'Closed', other: 'Filtered out', all: 'All' };

/** Which list a job is shown in. New jobs that break a rule are kept apart, so they are never queued by accident. */
export function viewOf(j: Pick<Job, 'status'>, v: Verdict): Exclude<View, 'all'> {
  switch (j.status) {
    case 'new':
      return v.kind === 'no' ? 'other' : 'new';
    case 'queued':
    case 'applying':
      return 'queued';
    case 'needs_review':
    case 'failed':
      return 'review';
    case 'applied':
      return 'applied';
    case 'interview':
    case 'offer':
      return 'interview';
    default:
      return 'closed';
  }
}

/** Statuses that mean an application to an opening is under way or done: being applied to, waiting for the person, applied, answered or failed. Queued is not one. */
const BUSY: JobStatus[] = TAKEN.filter((s) => s !== 'queued');

/** A twin of this job (same opening, another row) that is being applied to or further. The queue must not open a form for a job that has one. */
export function twinApplying(j: Pick<Job, 'id' | 'profileId' | 'company' | 'title' | 'dupKey'>, all: Job[]): Job | undefined {
  const opening = openingOf(j);
  return all.find((x) => x.id !== j.id && BUSY.includes(x.status) && openingOf(x) === opening);
}

/**
 * The saved job a Jobright card is: by its Jobright id, else by its opening (company and title, as `dupKey` reduces them), else by the loose match
 * of rows saved before the opening key existed. Of several rows of one opening, one that was acted on comes first, then the oldest.
 * Built once per list of cards: `all` can hold thousands of rows.
 */
export function cardFinder(all: Job[], profileId: string): (c: { key: string; company: string; title: string }) => Job | undefined {
  const byId = new Map<string, Job>();
  const byOpening = new Map<string, Job>();
  const byLoose = new Map<string, Job>();
  const better = (a: Job | undefined, b: Job) => !a || (TAKEN.includes(b.status) && !TAKEN.includes(a.status)) || (TAKEN.includes(b.status) === TAKEN.includes(a.status) && b.discoveredAt < a.discoveredAt);
  for (const j of all) {
    if (j.jobrightId && !byId.has(j.jobrightId)) byId.set(j.jobrightId, j);
    const o = openingOf(j);
    if (better(byOpening.get(o), j)) byOpening.set(o, j);
    const l = looseKey(j.company, j.title);
    if (!byLoose.has(l)) byLoose.set(l, j);
  }
  return (c) => byId.get(c.key) ?? byOpening.get(dupKey(profileId, c.company, c.title)) ?? byLoose.get(looseKey(c.company, c.title));
}

/**
 * May Jobright's auto-apply button be pressed for a card? Yes for a job Sobot does not have. For a job it has: only while it is new, not taken down,
 * and no twin was acted on (queued, being applied to or further). A queued or failed job, one waiting for the person, or one applied under
 * another spelling of the company would get a second application. Never when the ledger shows a press for the opening (`sent`), known job or not.
 */
export function mayPress(known: Pick<Job, 'status' | 'closedAt'> | undefined, twin: Job | undefined, sent?: unknown): boolean {
  if (sent) return false;
  if (!known) return true;
  return known.status === 'new' && !known.closedAt && !twin;
}

/**
 * The one row a press of Jobright's auto-apply button is recorded on: the first row with that Jobright id. Nothing when a row of that id,
 * or a twin of the row, already holds an application: a second row of one opening is never marked as applied.
 */
export function clickedRow(key: string, all: Job[]): Job | undefined {
  const rows = all.filter((j) => j.jobrightId === key);
  if (!rows.length || rows.some((j) => j.appliedAt)) return undefined;
  const row = rows[0];
  const opening = openingOf(row);
  return all.some((x) => x.id !== row.id && x.appliedAt && openingOf(x) === opening) ? undefined : row;
}
