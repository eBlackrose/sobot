/**
 * Job sites that publish a feed for programs to read. Each row says where the feed is, how often Sobot may read it,
 * what the site asks of its readers, and how its answer becomes a list of job cards. Nothing here asks anything:
 * `src/background/sites.ts` does the requests. The addresses and shapes were looked at on 2026-12-09, one request each.
 *
 * These feeds are slower than a company's own board (several are a day late on purpose). Their use is to tell Sobot which company posted:
 * a card goes to `noteSightings`, which reads that company's own board early, and a card of a company without a known board
 * is kept as a job the person applies to on the site.
 */
import { logoUrl } from './logo';
import { strip } from './boards';
import { xmlValue } from './xml';
import { dayOf } from './feed';
import type { Outcome } from './feed';
import { READERS, isReader } from './readers';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export type SiteId = 'hn' | 'himalayas' | 'remoteok' | 'wwr' | 'nomads' | 'remotefirst' | 'remotive' | 'jobicy';

/** One job card from a feed. */
export interface SiteItem {
  /** The site's own id for it. */
  key: string;
  company: string;
  title: string;
  /** Its page on the site: where the person reads it and applies, and the link the site asks to be credited with. */
  url: string;
  /** Other links in the card (Hacker News comments carry the company's own links). */
  links?: string[];
  location?: string;
  remote?: boolean;
  description?: string;
  salary?: string;
  postedAt?: number;
  /** The company's logo picture, when the site gives one. */
  logo?: string;
}

/** What Sobot remembers about one feed between reads. Kept in chrome.storage.local. */
export interface SiteState {
  /** The last read that worked. */
  at?: number;
  /** Not before this. Written before a request, so a worker that stops in the middle does not ask again at once. */
  nextAt?: number;
  pausedUntil?: number;
  /** Failed reads in a row. */
  fails?: number;
  /** The last failure or the reason for the pause, in plain words. */
  error?: string;
  etag?: string;
  /** Where the next page of this read starts (a feed that comes in pages). Gone when the read ends. */
  cursor?: string;
  /** Keys of the cards already seen, newest first. */
  ids: string[];
  /** Hacker News: this month's thread, when it was looked up, and the time of the newest comment read. */
  thread?: { id: string; title: string; at: number };
  since?: number;
}

export interface SiteStep {
  /** Cards on this page of the answer. */
  items: SiteItem[];
  /** Changes to the state. */
  patch?: Partial<SiteState>;
  /** Another request belongs to this read (the next page, or the list after a lookup). */
  more?: boolean;
}

export interface SiteFeed {
  /** As the site writes its name. */
  name: string;
  /** The site's front page, for the credit line. */
  home: string;
  /** The host the feed is read from. It must be in the manifest's host_permissions. */
  host: string;
  kind: 'json' | 'xml';
  /** Never read more often than this. */
  everyMs: number;
  /** Requests one read may take: pages, or a lookup before the list. */
  steps: number;
  /** How late the feed is, in the site's own account. */
  late: string;
  /** What the site asks of programs that read the feed, and how Sobot keeps to it. */
  asks: string;
  /** The address to ask next. */
  url(st: SiteState, now: number): string;
  /** What one answer holds. Throws when the answer is not the feed. `known`: is a card with this key already seen? */
  take(body: unknown, st: SiteState, now: number, known: (key: string) => boolean): SiteStep;
}

// ---------------------------------------------------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------------------------------------------------

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const when = (v: unknown): number | undefined => {
  const t = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : Date.parse(str(v));
  return Number.isFinite(t) && t > 0 ? t : undefined;
};
/** A date written without a time zone ("2026-12-07T01:10:52") is read as UTC, not as the reader's own zone. */
const whenUtc = (v: unknown): number | undefined => when(/[zZ]|[+-]\d\d:?\d\d$/.test(str(v)) ? v : `${str(v)}Z`);
const text = (html: unknown, max = 20_000): string | undefined => strip(str(html)).slice(0, max) || undefined;
const clean = (s: string) => strip(s).replace(/\s+/g, ' ').trim();
/** A place for a job that is remote: "Remote, USA Only". An empty region says worldwide. */
const remoteIn = (region: string) => `Remote, ${region || 'worldwide'}`;
const money = (min: unknown, max: unknown, cur: unknown): string | undefined => {
  const [a, b] = [Number(min), Number(max)];
  if (!(a > 0) && !(b > 0)) return undefined;
  const n = (v: number) => v.toLocaleString('en-US');
  return `${a > 0 && b > 0 && a !== b ? `${n(a)} to ${n(b)}` : n(a > 0 ? a : b)} ${str(cur) || 'USD'}`.trim();
};
const lastPart = (url: string) => url.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '';
const item = (i: SiteItem): SiteItem | undefined => {
  const out = { ...i, key: i.key.trim(), company: clean(i.company).slice(0, 120), title: clean(i.title).slice(0, 200) };
  if (!out.key || !out.company || !out.title || !/^https:\/\//.test(out.url)) return undefined;
  for (const k of Object.keys(out) as (keyof SiteItem)[]) if (out[k] === undefined || out[k] === '') delete out[k];
  return out;
};
/** The cards that could be read, each once: a real feed lists a job twice now and then (We Work Remotely, 2026-12-09). */
const items = (xs: (SiteItem | undefined)[]): SiteItem[] => {
  const seen = new Set<string>();
  return xs.filter((x): x is SiteItem => !!x && !seen.has(x.key) && !!seen.add(x.key));
};
const must = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`the answer has no ${what}`);
};

/** One `<item>` of an RSS feed: the text of each of its plain tags, entities and CDATA undone once. */
export function rssItems(xml: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const row: Record<string, string> = {};
    for (const t of m[1].matchAll(/<([a-zA-Z][\w:.-]*)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
      // The first tag of a name wins: a feed may repeat one inside a nested block.
      row[t[1].toLowerCase()] ??= xmlValue(t[2]);
    }
    out.push(row);
  }
  return out;
}

const rss = (body: unknown): Record<string, string>[] => {
  must(typeof body === 'string' && /<rss[\s>]/i.test(body.slice(0, 3000)), 'RSS feed');
  return rssItems(body as string);
};

// ---------------------------------------------------------------------------------------------------------------------
// Hacker News "Who is hiring?"
// ---------------------------------------------------------------------------------------------------------------------

const HN = 'https://hn.algolia.com/api/v1/search_by_date';
/** The thread is looked up again after this long: a new one opens on the first working day of a month. */
const HN_THREAD_FOR = 6 * HOUR;
const ROLE = /engineer|developer|programmer|scientist|designer|architect|manager|analyst|researcher|devops|\bsre\b|\blead\b|founding|head of|director|\bintern/i;
const NOT_A_PLACE = /^(full[- ]?time|part[- ]?time|contract|intern(ship)?s?|visa|salary|equity|\$|€|£|https?:)/i;

/**
 * One top-level comment of the thread as a card. The custom there is one line of "Company | Role | Place | REMOTE | ..." and then free text.
 * Nothing for a comment that does not follow it, and nothing for people looking for work.
 */
export function hnCard(hit: Record<string, unknown>): SiteItem | undefined {
  const html = str(hit.comment_text);
  const id = str(hit.objectID);
  if (!html || !id) return undefined;
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => clean(m[1])).filter((u) => /^https:\/\//.test(u));
  const head = clean(html.split(/<p>/i)[0]);
  if (/^seeking (work|freelancer)/i.test(head)) return undefined;
  const parts = head.split('|').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return undefined;
  // "Acme (YC W21) (https://acme.example)" is the company Acme.
  const company = parts[0].replace(/\s*\((yc\b[^)]*|https?:[^)]*)\)/gi, '').replace(/\s+https?:\S+/g, '').trim();
  const rest = parts.slice(1);
  const title = rest.find((p) => ROLE.test(p) && !/^https?:/i.test(p)) ?? rest[0];
  const where = rest.filter((p) => p !== title && !NOT_A_PLACE.test(p) && !/https?:\/\//i.test(p));
  const place = where.join(', ');
  const remote = /\bremote\b/i.test(place) && !/\b(no|not|non)[- ]remote\b/i.test(place);
  return item({ key: id, company, title, url: `https://news.ycombinator.com/item?id=${id}`, links, location: place, remote, description: text(html), postedAt: when(hit.created_at_i) });
}

const hn: SiteFeed = {
  name: 'Hacker News: Who is hiring?',
  home: 'https://news.ycombinator.com/',
  host: 'hn.algolia.com',
  kind: 'json',
  everyMs: 10 * MIN,
  steps: 2,
  late: 'Minutes. Companies post there themselves, in one thread a month.',
  asks: 'The search service of Hacker News allows 10,000 requests an hour. Sobot asks six times an hour.',
  url: (st, now) =>
    !st.thread || now - st.thread.at >= HN_THREAD_FOR
      ? `${HN}?tags=story,author_whoishiring&hitsPerPage=6`
      : `${HN}?tags=comment,story_${st.thread.id}&hitsPerPage=1000${st.since ? `&numericFilters=created_at_i>${Math.floor(st.since / 1000)}` : ''}`,
  take(body, st, now) {
    const hits = obj(body).hits;
    must(Array.isArray(hits), 'list of hits');
    const rows = list(hits).map(obj);
    if (!st.thread || now - st.thread.at >= HN_THREAD_FOR) {
      const t = rows.find((h) => /^ask hn: who is hiring\?/i.test(str(h.title)));
      must(!!t && !!str(t.objectID), '"Who is hiring?" thread');
      const id = str(t!.objectID);
      // A new month's thread starts from its first comment.
      return { items: [], patch: { thread: { id, title: str(t!.title), at: now }, ...(st.thread && st.thread.id !== id ? { since: 0 } : {}) }, more: true };
    }
    const thread = st.thread.id;
    const newest = Math.max(st.since ?? 0, ...rows.map((h) => when(h.created_at_i) ?? 0));
    // Replies to a posting are not postings.
    return { items: items(rows.filter((h) => str(h.parent_id) === thread).map(hnCard)), patch: { since: newest } };
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// The other feeds
// ---------------------------------------------------------------------------------------------------------------------

const himalayas: SiteFeed = {
  name: 'Himalayas',
  home: 'https://himalayas.app/jobs',
  host: 'himalayas.app',
  kind: 'json',
  everyMs: HOUR,
  steps: 5,
  late: 'Up to two hours: the feed is handed out from a copy that old.',
  asks: 'At most 20 jobs a request, and a link back to the job on Himalayas. Sobot reads at most five pages an hour and opens the job on Himalayas.',
  url: (st) => `https://himalayas.app/jobs/api?limit=20${st.cursor ? `&cursor=${encodeURIComponent(st.cursor)}` : ''}`,
  take(body, _st, _now, known) {
    const o = obj(body);
    must(Array.isArray(o.jobs), 'list of jobs');
    const got = items(
      list(o.jobs).map(obj).map((j) => {
        const url = str(j.guid) || str(j.applicationLink).replace(/[?#].*$/, '');
        return item({ key: lastPart(url), company: str(j.companyName), title: str(j.title), url, location: remoteIn(list(j.locationRestrictions).map(str).filter(Boolean).join(', ')), remote: true, description: text(j.description) ?? text(j.excerpt), salary: money(j.minSalary, j.maxSalary, j.currency), postedAt: when(j.pubDate), logo: logoUrl(j.companyLogo) });
      }),
    );
    // The next page only while everything on this one is new. The place in the list is kept for the length of one read.
    const next = str(o.nextCursor);
    const more = !!next && got.length > 0 && got.every((i) => !known(i.key));
    return { items: got, patch: { cursor: more ? next : undefined }, more };
  },
};

const remoteok: SiteFeed = {
  name: 'Remote OK',
  home: 'https://remoteok.com/',
  host: 'remoteok.com',
  kind: 'json',
  everyMs: HOUR,
  steps: 1,
  late: 'A day, on purpose.',
  asks: 'A link back to the job on Remote OK and Remote OK named as the source. Sobot shows "via Remote OK" and opens the job there.',
  url: () => 'https://remoteok.com/api',
  take(body) {
    must(Array.isArray(body), 'list of jobs');
    // The first row is the site's note about its terms, not a job.
    return { items: items(list(body).map(obj).filter((j) => str(j.id)).map((j) => item({ key: str(j.id), company: str(j.company), title: str(j.position), url: str(j.url).replace(/^https:\/\/remoteok\.com/i, 'https://remoteok.com'), location: remoteIn(str(j.location)), remote: true, description: text(j.description), salary: money(j.salary_min, j.salary_max, 'USD'), postedAt: when(j.epoch) ?? when(j.date), logo: logoUrl(j.company_logo) ?? logoUrl(j.logo) }))) };
  },
};

const wwr: SiteFeed = {
  name: 'We Work Remotely',
  home: 'https://weworkremotely.com/',
  host: 'weworkremotely.com',
  kind: 'xml',
  everyMs: HOUR,
  steps: 1,
  late: 'About an hour.',
  asks: 'The feed says to come back once an hour. Sobot opens the job on We Work Remotely.',
  url: () => 'https://weworkremotely.com/remote-jobs.rss',
  take(body) {
    return {
      items: items(
        rss(body).map((r) => {
          // "Acme: Senior Engineer"
          const cut = (r.title ?? '').indexOf(': ');
          const url = (r.guid || r.link || '').replace(/[?#].*$/, '');
          return item({ key: lastPart(url), company: cut > 0 ? r.title.slice(0, cut) : '', title: cut > 0 ? r.title.slice(cut + 2) : '', url, location: remoteIn(r.region ?? ''), remote: true, description: text(r.description), postedAt: when(r.pubdate) });
        }),
      ),
    };
  },
};

const nomads: SiteFeed = {
  name: 'Working Nomads',
  home: 'https://www.workingnomads.com/jobs',
  host: 'www.workingnomads.com',
  kind: 'json',
  everyMs: HOUR,
  steps: 1,
  late: 'Minutes to hours.',
  asks: 'Nothing is written down. Sobot asks once an hour and opens the job through the Working Nomads link.',
  url: () => 'https://www.workingnomads.com/api/exposed_jobs/',
  take(body) {
    must(Array.isArray(body), 'list of jobs');
    return { items: items(list(body).map(obj).map((j) => item({ key: /\/(\d+)\/?$/.exec(str(j.url))?.[1] ?? '', company: str(j.company_name), title: str(j.title), url: str(j.url), location: str(j.location) || remoteIn(''), remote: true, description: text(j.description), postedAt: when(j.pub_date) }))) };
  },
};

const remotefirst: SiteFeed = {
  name: 'Remote First Jobs',
  home: 'https://remotefirstjobs.com/',
  host: 'remotefirstjobs.com',
  kind: 'xml',
  everyMs: HOUR,
  steps: 1,
  late: 'About an hour: the feed is handed out from a copy that old.',
  asks: 'Nothing is written down. Sobot asks once an hour and opens the job on Remote First Jobs.',
  url: () => 'https://remotefirstjobs.com/rss/jobs.rss',
  take(body) {
    return {
      items: items(
        rss(body).map((r) => {
          // "Senior Engineer at Acme"
          const cut = (r.title ?? '').lastIndexOf(' at ');
          const url = (r.link ?? '').replace(/[?#].*$/, '');
          return item({ key: r.guid || lastPart(url), company: cut > 0 ? r.title.slice(cut + 4) : '', title: cut > 0 ? r.title.slice(0, cut) : '', url, remote: true, description: text(r.description), postedAt: when(r.pubdate) });
        }),
      ),
    };
  },
};

const remotive: SiteFeed = {
  name: 'Remotive',
  home: 'https://remotive.com/',
  host: 'remotive.com',
  kind: 'json',
  // "At most four times a day."
  everyMs: 6.5 * HOUR,
  steps: 1,
  late: 'A day, on purpose.',
  asks: 'At most four reads a day, a link back to the job on Remotive, Remotive named as the source, and no passing the jobs on to other job sites. Sobot reads it under four times a day, shows "via Remotive", opens the job there and passes nothing on.',
  url: () => 'https://remotive.com/api/remote-jobs',
  take(body) {
    const o = obj(body);
    must(Array.isArray(o.jobs), 'list of jobs');
    return { items: items(list(o.jobs).map(obj).map((j) => item({ key: str(j.id), company: str(j.company_name), title: str(j.title), url: str(j.url), location: remoteIn(str(j.candidate_required_location)), remote: true, description: text(j.description), salary: str(j.salary) || undefined, postedAt: whenUtc(j.publication_date), logo: logoUrl(j.company_logo) ?? logoUrl(j.company_logo_url) }))) };
  },
};

const jobicy: SiteFeed = {
  name: 'Jobicy',
  home: 'https://jobicy.com/',
  host: 'jobicy.com',
  kind: 'json',
  everyMs: 2 * HOUR,
  steps: 1,
  late: 'A few hours.',
  asks: 'Jobicy credited with a link to the job, and applying only through that link. Sobot shows "via Jobicy" and opens the job there.',
  url: () => 'https://jobicy.com/api/jobs?count=50',
  take(body) {
    const o = obj(body);
    must(Array.isArray(o.jobs), 'list of jobs');
    return { items: items(list(o.jobs).map(obj).map((j) => item({ key: str(j.id), company: str(j.companyName), title: str(j.jobTitle), url: str(j.url), location: remoteIn(str(j.jobGeo)), remote: true, description: text(j.jobDescription) ?? text(j.jobExcerpt), salary: money(j.salaryMin, j.salaryMax, j.salaryCurrency), postedAt: when(j.pubDate), logo: logoUrl(j.companyLogo) }))) };
  },
};

/** Every feed Sobot can read, in the order they are shown: the quickest first. */
export const SITES: Record<SiteId, SiteFeed> = { hn, himalayas, wwr, nomads, remotefirst, jobicy, remoteok, remotive };
export const SITE_IDS = Object.keys(SITES) as SiteId[];
export const isSite = (id: string | undefined): id is SiteId => !!id && Object.hasOwn(SITES, id);
/** The site's name for a line such as "via Remote OK"; the word itself for one that is not known. */
export const siteFeedName = (id: string | undefined): string => (isSite(id) ? SITES[id].name : isReader(id) ? READERS[id].name : (id ?? ''));

// ---------------------------------------------------------------------------------------------------------------------
// Decisions about a read
// ---------------------------------------------------------------------------------------------------------------------

export const SITE_FEED = {
  /** A card older than this says nothing about how late its source is: it was listed again, or found on a second page. */
  lateMaxMs: 7 * DAY,
  timeoutMs: 20_000,
  /** Keys of seen cards kept per feed. */
  idsMax: 5000,
  /** Between two requests of one read. */
  gapMs: 2000,
  /** A feed that says "too many requests" is left alone this long, twice as long each time in a row, a day at most. */
  slowMs: 6 * HOUR,
  /** A feed that refuses or shows a check for robots is left alone for a day. */
  refusedMs: DAY,
  /** A card older than this is not news about its company: no board is read early for it. */
  newsMs: 3 * DAY,
};

/** Is it this feed's turn? Never while its pause runs, and never before the time it was given after its last request. */
export const siteDue = (st: SiteState | undefined, now: number): boolean => (st?.pausedUntil ?? 0) <= now && (st?.nextAt ?? 0) <= now;

/** What an answer is, for a feed of this kind. A web page where the feed was expected is a check for robots or a sign-in wall, never "no jobs". */
export function siteOutcome(a: { status: number; type?: string | null; challenge?: boolean; text?: string; moved?: boolean }, kind: 'json' | 'xml'): { outcome: Outcome; body?: unknown } {
  if (!a.status) return { outcome: 'failed' };
  if (a.challenge) return { outcome: 'blocked' };
  if (a.status === 304) return { outcome: 'same' };
  if (a.status === 429 || a.status === 503) return { outcome: 'throttled' };
  if (a.status === 401 || a.status === 403) return { outcome: 'blocked' };
  if (a.status === 404 || a.status === 410) return { outcome: 'gone' };
  if (a.status !== 200 || a.text === undefined) return { outcome: 'failed' };
  const page = /<(!doctype html|html)[\s>]/i.test(a.text.slice(0, 2000));
  // A page that another host sent (the sign-in page of a hotel network) is not the site refusing.
  if (page) return { outcome: a.moved ? 'failed' : 'blocked' };
  if (kind === 'xml') return /<rss[\s>]/i.test(a.text.slice(0, 3000)) ? { outcome: 'ok', body: a.text } : { outcome: 'failed' };
  try {
    return { outcome: 'ok', body: JSON.parse(a.text) as unknown };
  } catch {
    return { outcome: 'failed' };
  }
}

const clockOf = (t: number, now: number) => {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}${dayOf(t) === dayOf(now) ? '' : ' tomorrow'}`;
};

/**
 * The feed's state after a read. A read that worked comes round again after the feed's own interval. A feed that refuses is left alone
 * (see `SITE_FEED`), and the site's own "retry after" is believed when it is longer, up to a day. A read that failed is tried again
 * after the interval, doubled for each failure in a row, a day at most. `why`: what went wrong, for the person.
 */
export function siteAfter(st: SiteState, feed: Pick<SiteFeed, 'name' | 'everyMs'>, o: Outcome, now: number, x: { status?: number; retryAfterMs?: number; why?: string } = {}): SiteState {
  const next: SiteState = { ...st };
  if (o === 'ok' || o === 'same') {
    next.at = now;
    next.nextAt = now + feed.everyMs;
    next.fails = 0;
    delete next.error;
    delete next.pausedUntil;
    return next;
  }
  const fails = (st.fails ?? 0) + 1;
  next.fails = fails;
  if (o === 'throttled' || o === 'blocked') {
    const own = o === 'blocked' ? SITE_FEED.refusedMs : Math.min(SITE_FEED.slowMs * 2 ** (fails - 1), DAY);
    const until = now + Math.min(Math.max(own, x.retryAfterMs ?? 0), DAY);
    next.pausedUntil = until;
    next.nextAt = until;
    const what = o === 'throttled' ? `${feed.name} asked Sobot to slow down${x.status ? ` (${x.status})` : ''}.` : x.status === 401 || x.status === 403 ? `${feed.name} refused the request (${x.status}).` : `${feed.name} showed a check for robots instead of its feed.`;
    next.error = `${what} Sobot leaves it alone until ${clockOf(until, now)} and then tries again.`;
    return next;
  }
  next.nextAt = now + Math.min(feed.everyMs * 2 ** (fails - 1), DAY);
  next.error =
    o === 'gone'
      ? `${feed.name} has no feed at the address Sobot knows (${x.status ?? 404}). The site may have moved it: switch this feed off, and look for an update of Sobot.`
      : `The feed of ${feed.name} could not be read (${x.why ?? (x.status ? `it answered ${x.status}` : 'no answer')}). Sobot tries again at ${clockOf(next.nextAt, now)}.`;
  return next;
}

/** The state with these cards remembered as seen, newest first. */
export const withSeen = (st: SiteState, keys: string[]): SiteState => (keys.length ? { ...st, ids: [...new Set([...keys, ...st.ids])].slice(0, SITE_FEED.idsMax) } : st);

/** Is a card still news about its company? One without a date is, on any read but the first. */
export const isNews = (i: Pick<SiteItem, 'postedAt'>, first: boolean, now: number): boolean => (i.postedAt === undefined ? !first : now - i.postedAt <= SITE_FEED.newsMs);
