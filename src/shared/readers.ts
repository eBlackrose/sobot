/**
 * Reading job sites in the person's own tabs. A reader looks at a page the person has open and lists the job cards on it:
 * it only looks. It never clicks, scrolls, types, asks the site for anything or changes the page, and it runs on a site
 * only after the person allowed that site in Chrome's own prompt. What it finds goes to the background as sightings.
 *
 * A card is found by its link: every site here gives a job its own address with an id in it, which changes far less often than
 * class names do. Around the link, the site's own `data-` attributes are tried first and the card's plain lines of text second,
 * so a reader still works when a site renames its styles.
 */
import { strip } from './boards';
import type { SiteItem } from './sites';

export type ReaderId = 'builtin' | 'hiringcafe' | 'indeed' | 'glassdoor' | 'linkedin';

export interface PageReader {
  name: string;
  /** Where the reader runs once the person allowed it (Chrome match patterns). */
  matches: string[];
  /** What Chrome is asked to allow. */
  origins: string[];
  /** A job's own address on this site; the job's id is the first group. */
  job: RegExp;
  /** An attribute that carries the job's id on the link or the card, where the address alone does not. */
  idAttr?: string;
  /** The job's page, from its id. */
  link(id: string, href: string): string;
  /** The site's own marks for a card and its parts, most stable first. Any may match nothing: then the card's lines of text are used. */
  card?: string;
  title?: string;
  company?: string;
  place?: string;
  /** Which comes first in a card's text when no mark tells: the job's title or the company's name. */
  first: 'title' | 'company';
  /** Pages that are a sign-in wall, by their path. */
  wall?: RegExp;
  /** Were the marks above compared with the real site? Until then the reader may miss cards there. */
  proven: boolean;
  /** When and how they were compared, or why not yet. */
  checked: string;
  /** Said beside the switch. */
  warning?: string;
  /** When Sobot opens the person's saved searches by itself (see `patrol.ts`): no more often than this, and no more pages a day. */
  patrol: { everyMs: number; perDay: number };
  /** Said beside the patrol's switch. */
  patrolWarning?: string;
}

export const READERS: Record<ReaderId, PageReader> = {
  builtin: {
    name: 'Built In',
    patrol: { everyMs: 20 * 60_000, perDay: 40 },
    matches: ['https://builtin.com/*', 'https://www.builtin.com/*'],
    origins: ['https://builtin.com/*', 'https://www.builtin.com/*'],
    job: /^https:\/\/(?:www\.)?builtin\.com\/job\/[^/?#]+\/(\d+)/,
    link: (id, href) => href.replace(/[?#].*$/, '') || `https://builtin.com/job/x/${id}`,
    card: '[data-id="job-card"]',
    title: '[data-id="job-card-title"]',
    company: '[data-id="company-title"]',
    first: 'company',
    proven: true,
    checked: 'on 2026-12-09, with its public list of jobs',
  },
  hiringcafe: {
    name: 'HiringCafe',
    patrol: { everyMs: 20 * 60_000, perDay: 40 },
    matches: ['https://hiring.cafe/*'],
    origins: ['https://hiring.cafe/*'],
    job: /^https:\/\/hiring\.cafe\/viewjob\/([\w-]{4,})/,
    link: (id) => `https://hiring.cafe/viewjob/${id}`,
    first: 'title',
    proven: false,
    checked: 'not yet. The site answers a program with a check for robots, so it can only be compared in your own browser',
  },
  indeed: {
    name: 'Indeed',
    patrol: { everyMs: 30 * 60_000, perDay: 24 },
    patrolWarning: 'Indeed often shows a check for robots to a page nobody is looking at. If it does, Sobot stops for a day and reads Indeed only while you browse it.',
    matches: ['https://www.indeed.com/*'],
    origins: ['https://www.indeed.com/*'],
    job: /^https:\/\/www\.indeed\.com\/(?:rc\/clk|viewjob|m\/viewjob|pagead\/clk)\b[^#]*?[?&]jk=([0-9a-f]{8,20})/,
    idAttr: 'data-jk',
    link: (id) => `https://www.indeed.com/viewjob?jk=${id}`,
    title: 'h2 [title]',
    company: '[data-testid="company-name"]',
    place: '[data-testid="text-location"]',
    first: 'title',
    proven: false,
    checked: 'not yet. That needs a page from your own browser',
  },
  glassdoor: {
    name: 'Glassdoor',
    patrol: { everyMs: 30 * 60_000, perDay: 24 },
    patrolWarning: 'Glassdoor often shows a check for robots or a sign-in page to a page nobody is looking at. If it does, Sobot stops for a day and reads Glassdoor only while you browse it.',
    matches: ['https://www.glassdoor.com/*'],
    origins: ['https://www.glassdoor.com/*'],
    job: /^https:\/\/www\.glassdoor\.com\/(?:job-listing|partner\/jobListing)[^#]*?[?&](?:jl|jobListingId)=(\d+)/,
    link: (id, href) => href.replace(/#.*$/, '') || `https://www.glassdoor.com/job-listing/?jl=${id}`,
    card: '[data-test="jobListing"]',
    title: '[data-test="job-title"]',
    company: '[data-test="employer-name"]',
    place: '[data-test="emp-location"]',
    first: 'company',
    wall: /^\/(profile\/login|member\/auth)/,
    proven: false,
    checked: 'not yet. That needs a page from your own browser',
  },
  linkedin: {
    name: 'LinkedIn',
    // Once an hour at most, and few pages a day: the less LinkedIn sees of it, the better.
    patrol: { everyMs: 60 * 60_000, perDay: 10 },
    patrolWarning: 'This is the riskiest thing Sobot can do with your LinkedIn account: pages opened by a program, on a schedule, are what LinkedIn looks for. Reading only while you browse is much safer. If you switch this on, you accept that LinkedIn may limit or close the account.',
    // Only its job pages: nothing else on LinkedIn is looked at.
    matches: ['https://www.linkedin.com/jobs/*'],
    origins: ['https://www.linkedin.com/*'],
    job: /^https:\/\/www\.linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/,
    idAttr: 'data-job-id',
    link: (id) => `https://www.linkedin.com/jobs/view/${id}/`,
    card: '[data-occludable-job-id], [data-job-id]',
    first: 'title',
    wall: /^\/(authwall|login|uas\/login|checkpoint|signup)/,
    proven: false,
    checked: 'not yet. That needs a page from your own browser',
    warning: 'LinkedIn forbids programs that read its pages, and it can limit or close an account for it. Sobot only looks at job pages you open yourself, never clicks and never asks LinkedIn for anything, but the risk is yours. Leave this off if your account matters to you.',
  },
};

export const READER_IDS = Object.keys(READERS) as ReaderId[];
export const isReader = (id: string | undefined): id is ReaderId => !!id && Object.hasOwn(READERS, id);

/**
 * The reader for a page, by its address: the one whose `matches` the address fits, so a page a reader is not meant for
 * (anything on LinkedIn but its job pages) has none. Every pattern here is a full address with a star at its end.
 */
export function readerFor(url: string | undefined): ReaderId | undefined {
  let href: string;
  try {
    href = new URL(url ?? '').href;
  } catch {
    return undefined;
  }
  return READER_IDS.find((id) => READERS[id].matches.some((p) => href.startsWith(p.replace(/\*$/, ''))));
}

/** How many cards one page may hand over at a time; a list is seldom longer than 50. */
export const CARDS_MAX = 60;

/** One job card as a page shows it. */
export interface PageCard {
  key: string;
  title: string;
  company: string;
  url: string;
  location?: string;
  remote?: boolean;
  /** How long ago the card says the job was posted, in ms. */
  ageMs?: number;
  description?: string;
}

/** What a reader last saw, kept per site. */
export interface ReaderState {
  /** When it last handed over a list of cards. */
  at?: number;
  /** The last page it looked at was a sign-in wall or a check for robots, and when. Gone after the next list it reads. */
  wall?: 'sign-in' | 'check';
  wallAt?: number;
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** A card as the rest of Sobot takes cards from job sites. The date is worked out from "3 hours ago", so it is the site's, not the employer's. */
export function cardItem(c: PageCard, now: number): SiteItem {
  const i: SiteItem = { key: c.key, company: c.company, title: c.title, url: c.url };
  if (c.location) i.location = c.location;
  if (c.remote) i.remote = true;
  if (c.description) i.description = c.description;
  if (c.ageMs !== undefined) i.postedAt = now - c.ageMs;
  return i;
}

/** Was the card's job posted longer ago than the person wants to hear about? One without an age is not: the site lists it now. */
export const tooOld = (c: Pick<PageCard, 'ageMs'>, maxAgeDays: number): boolean => c.ageMs !== undefined && c.ageMs > maxAgeDays * DAY;

/** "3 Hours Ago", "Posted 2 days ago", "Just posted", "Yesterday", "30+ days ago" as an age. Nothing for other text. */
export function ageOf(text: string): number | undefined {
  const t = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (/\b(just (now|posted)|today|moments? ago)\b/.test(t)) return 0;
  if (/\byesterday\b/.test(t)) return DAY;
  // "3 hours ago", "30+ days ago", "2d ago"; or the whole text in short form, as some sites write it: "2d", "posted 3w".
  const m = /(\d+)\+? ?(minute|min|hour|hr|day|week|month|mo|m|h|d|w)s? ago\b/.exec(t) ?? /^(?:re)?(?:posted|active)? ?(\d+)\+? ?(mo|m|h|d|w)$/.exec(t);
  if (!m) return undefined;
  const unit = { minute: MIN, min: MIN, m: MIN, hour: HOUR, hr: HOUR, h: HOUR, day: DAY, d: DAY, week: 7 * DAY, w: 7 * DAY, month: 30 * DAY, mo: 30 * DAY }[m[2]] ?? DAY;
  return Number(m[1]) * unit;
}

const tidy = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
// What a card says besides the job, its company and its place.
const NOISE = /^(new|promoted|sponsored|featured|easy apply|quick apply|apply( now)?|save|saved|hide|share|viewed|actively (hiring|recruiting)|be an early applicant|top applicant|urgently hiring|hiring multiple candidates|\d+(\.\d+)?( ?★)?|[\d,]+ (applicants?|reviews?)|with verification)$/i;
// A line that says where: a word for it in any case, or "City, ST" with the state in capitals.
const PLACE = { test: (l: string) => /\b(remote|hybrid|on-?site|in[- ]office|united states|usa|u\.s\.|canada|united kingdom|europe|worldwide|anywhere)\b/i.test(l) || /, ?[A-Z]{2}\b/.test(l) };
const PAY = /[$€£]\s?\d|\d\s?k\b.*\b(year|yr|hour|hr|month|annual|annually|salary)\b/i;
/** A card says a handful of things. A box with more lines of text than this is a whole page, not a card. */
const CARD_LINES = 25;

/** The lines of text of a card, in reading order: the text of every element that holds text itself, each once. */
function lines(card: Element): string[] {
  const out: string[] = [];
  const walk = (el: Element) => {
    if (/^(script|style|svg|noscript|template)$/i.test(el.tagName)) return;
    const own = tidy([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    if (own.length >= 2 && own.length <= 140 && !out.includes(own)) out.push(own);
    for (const c of el.children) walk(c);
  };
  walk(card);
  return out;
}

const first = (root: Element, selector: string | undefined): string => {
  if (!selector) return '';
  try {
    const el = root.querySelector(selector);
    return tidy(el?.getAttribute('title') || el?.textContent);
  } catch {
    return '';
  }
};

function idOf(reader: PageReader, a: Element, href: string): string | undefined {
  const m = reader.job.exec(href);
  if (m) return m[1];
  if (!reader.idAttr) return undefined;
  const marked = a.closest(`[${reader.idAttr}]`);
  const id = tidy(marked?.getAttribute(reader.idAttr));
  return /^[\w-]{4,40}$/.test(id) ? id : undefined;
}

/**
 * The job cards on a page. `base`: the page's address, for links written without a host.
 * A card without a title or a company is left out: a guess would name the wrong company's board.
 */
export function readCards(doc: Document, id: ReaderId, base: string): PageCard[] {
  const reader = READERS[id];
  const found = new Map<string, { a: Element; href: string }>();
  for (const a of doc.querySelectorAll('a[href]')) {
    let href: string;
    try {
      href = new URL(a.getAttribute('href') ?? '', base).href;
    } catch {
      continue;
    }
    const key = idOf(reader, a, href);
    // The first link of a job is its title link on every site here; later ones are logos and buttons.
    if (key && !found.has(key)) found.set(key, { a, href });
  }
  const jobLinks = [...found.values()].map((f) => f.a);
  const out: PageCard[] = [];
  for (const [key, { a, href }] of found) {
    // The card: the site's own mark, else the largest box around the link that holds no other job.
    let card: Element | null = null;
    let marked = true;
    if (reader.card) {
      try {
        card = a.closest(reader.card);
      } catch {
        card = null;
      }
    }
    if (!card) {
      marked = false;
      card = a;
      for (let up = a.parentElement, i = 0; up && i < 8 && up !== doc.body; up = up.parentElement, i++) {
        if (jobLinks.some((other) => other !== a && up!.contains(other))) break;
        card = up;
      }
    }
    const text = lines(card).filter((l) => !NOISE.test(l));
    // A box found without the site's mark is trusted only as one of several, and only while it is small: around a single job link
    // the "largest box" is the whole page, and its first line of text is the site's menu, not a company.
    if (!marked && (found.size < 2 || text.length > CARD_LINES)) continue;
    const title = first(card, reader.title) || tidy(a.textContent) || tidy(a.getAttribute('aria-label')) || (reader.first === 'title' ? text[0] : text[1]) || '';
    const rest = text.filter((l) => l !== title && !l.includes(title) && ageOf(l) === undefined && !PAY.test(l));
    const company = first(card, reader.company) || rest.find((l) => !PLACE.test(l)) || '';
    const place = first(card, reader.place) || rest.filter((l) => l !== company && PLACE.test(l)).join(', ');
    const age = text.map(ageOf).find((v) => v !== undefined);
    if (!title || !company || title === company) continue;
    const c: PageCard = { key, title: title.slice(0, 200), company: company.slice(0, 120), url: reader.link(key, href) };
    if (place) c.location = place.slice(0, 160);
    if (/\bremote\b/i.test(`${place} ${text.join(' ')}`) && !/\b(not|no|non)[- ]remote\b/i.test(text.join(' '))) c.remote = true;
    if (age !== undefined) c.ageMs = age;
    out.push(c);
  }
  return [...out, ...postingsIn(doc, id, base).filter((p) => !found.has(p.key))];
}

/**
 * Jobs a page describes in the form search engines read (JSON-LD "JobPosting"): the open job on a job's own page.
 * It does not depend on the page's markup at all.
 */
export function postingsIn(doc: Document, id: ReaderId, base: string): PageCard[] {
  const reader = READERS[id];
  const out: PageCard[] = [];
  const take = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(take);
    const x = o as Record<string, unknown>;
    if (Array.isArray(x['@graph'])) take(x['@graph']);
    if (x['@type'] !== 'JobPosting') return;
    const org = x.hiringOrganization as Record<string, unknown> | string | undefined;
    const company = tidy(typeof org === 'string' ? org : (org?.name as string));
    const title = tidy(x.title as string);
    const key = reader.job.exec(base)?.[1] ?? (reader.idAttr ? new URL(base).searchParams.get(reader.idAttr.replace('data-', '')) : null) ?? '';
    if (!title || !company || !key) return;
    const where = [x.jobLocation].flat().map((l) => {
      const a = (l as { address?: Record<string, unknown> } | undefined)?.address ?? {};
      return [a.addressLocality, a.addressRegion, a.addressCountry].map((v) => tidy(typeof v === 'string' ? v : ((v as { name?: string } | undefined)?.name ?? ''))).filter(Boolean).join(', ');
    });
    const remote = x.jobLocationType === 'TELECOMMUTE';
    const c: PageCard = { key, title: title.slice(0, 200), company: company.slice(0, 120), url: reader.link(key, base) };
    const place = [remote ? 'Remote' : '', ...where].filter(Boolean).join(', ');
    if (place) c.location = place.slice(0, 160);
    if (remote) c.remote = true;
    const posted = Date.parse(tidy(x.datePosted as string));
    if (Number.isFinite(posted)) c.ageMs = Math.max(0, Date.now() - posted);
    const text = strip(typeof x.description === 'string' ? x.description : '').slice(0, 20_000);
    if (text) c.description = text;
    out.push(c);
  };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      take(JSON.parse(s.textContent ?? ''));
    } catch {
      // A broken block is somebody else's; the next one may be fine.
    }
  }
  return out.slice(0, 5);
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? tidy(v).slice(0, max) : '');

/** The site of an address or of a match pattern, without "www.". Nothing for what is not an https address. */
function siteOf(url: string): string {
  try {
    const u = new URL(url.replace(/\*$/, ''));
    return u.protocol === 'https:' ? u.host.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

/**
 * What a page handed over, checked before anything is done with it: only cards with a key, a title, a company and
 * a link to a job on that same site are taken, each key once.
 */
export function cleanCards(raw: unknown, id: ReaderId): PageCard[] {
  const home = siteOf(READERS[id].origins[0]);
  const out: PageCard[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(raw) ? raw.slice(0, CARDS_MAX) : []) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const key = text(x.key, 41);
    const title = text(x.title, 200);
    const company = text(x.company, 120);
    const url = text(x.url, 600);
    if (!/^[\w-]{4,40}$/.test(key) || seen.has(key) || !title || !company || siteOf(url) !== home) continue;
    seen.add(key);
    const c: PageCard = { key, title, company, url };
    const place = text(x.location, 160);
    if (place) c.location = place;
    if (x.remote === true) c.remote = true;
    if (typeof x.ageMs === 'number' && Number.isFinite(x.ageMs) && x.ageMs >= 0) c.ageMs = x.ageMs;
    const about = typeof x.description === 'string' ? x.description.slice(0, 20_000) : '';
    if (about) c.description = about;
    out.push(c);
  }
  return out;
}

/**
 * Is the page a sign-in wall or a check for robots instead of jobs? A reader that sees one reads nothing there,
 * and the background is told, so nothing keeps opening the site.
 */
export function pageWall(doc: Document, url: string, id: ReaderId): 'sign-in' | 'check' | undefined {
  const reader = READERS[id];
  let path = '/';
  try {
    path = new URL(url).pathname;
  } catch {
    /* keep the root */
  }
  const title = tidy(doc.title);
  if (/just a moment|attention required|security check|verify (that )?you are (a )?human|are you a robot|access denied|unusual (activity|traffic)|help us protect/i.test(title)) return 'check';
  for (const f of doc.querySelectorAll('iframe[src]')) if (/captcha|challenge|turnstile|arkoselabs|px-cdn|perimeterx/i.test(f.getAttribute('src') ?? '')) return 'check';
  if (doc.querySelector('#challenge-form, #px-captcha, [id^="cf-chl"], .g-recaptcha, .h-captcha')) return 'check';
  if (reader.wall?.test(path)) return 'sign-in';
  return undefined;
}
