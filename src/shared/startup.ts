import { fillable } from './ats';
import { misfit, type Misfit, type Rules } from './target';
import type { CompanyInfo, Job, Settings } from './types';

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

/** What is known about a job's company: what was saved or typed first, then what the AI read from the posting. */
export function companyInfo(j: Pick<Job, 'companyInfo' | 'notes' | 'analysis'>): CompanyInfo {
  const old = infoFromText(j.notes);
  const own = j.companyInfo ?? {};
  const a = j.analysis;
  return {
    ...own,
    stage: own.stage || old.stage || a?.companyStage || undefined,
    size: own.size || old.size || a?.companySize || undefined,
    founded: year(own.founded) ?? old.founded ?? year(a?.companyFounded),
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
 * fact over a limit; "yes" needs both size and founding year, so nothing is
 * assumed about a company we know too little about.
 */
export function startupVerdict(c: CompanyInfo, s: Pick<Settings, 'startupMaxSize' | 'startupMaxAge'>, thisYear = new Date().getFullYear()): Verdict {
  const people = sizeMax(c.size);
  const age = c.founded ? thisYear - c.founded : undefined;
  const over: string[] = [];
  if (people !== undefined && people > s.startupMaxSize) over.push(`${c.size} people (your limit is ${s.startupMaxSize})`);
  if (age !== undefined && age > s.startupMaxAge) over.push(`founded ${c.founded} (your limit is ${s.startupMaxAge} years)`);
  if (over.length) return { kind: 'no', why: over.join(', ') };
  const missing = [people === undefined && 'company size', age === undefined && 'founding year'].filter(Boolean);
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

/**
 * May autopilot queue this job without asking? Only a new job with a form Sobot
 * fills by itself, a good enough fit, and a company that is a startup, or
 * (when the person allows it) one nothing is known against.
 */
export function autoApply(j: Pick<Job, 'status' | 'applyUrl' | 'score'>, v: Verdict, s: Pick<Settings, 'autoApplyUnknown' | 'minScore'>): boolean {
  return j.status === 'new' && !whyNotAuto(j, v, s);
}

/** Why autopilot leaves a new job for the person, in words for the Jobs page. Nothing when it would queue it. */
export function whyNotAuto(j: Pick<Job, 'applyUrl' | 'score'>, v: Verdict, s: Pick<Settings, 'autoApplyUnknown' | 'minScore'>): string | undefined {
  if (v.kind === 'no') return v.why || 'it breaks one of your rules';
  if (!j.applyUrl) return 'no application link';
  if (!fillable(j.applyUrl)) {
    let site = 'its site';
    try {
      site = new URL(j.applyUrl).hostname.split('.').slice(-2).join('.');
    } catch {
      /* keep the general word */
    }
    return `the form is on ${site}, which Sobot cannot fill`;
  }
  if (v.kind === 'unknown' && !s.autoApplyUnknown) return v.why || 'too little is known about the company';
  if (j.score === undefined) return 'no fit score yet';
  if (j.score < s.minScore) return `fit ${j.score} is under your minimum of ${s.minScore}`;
  return undefined;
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
