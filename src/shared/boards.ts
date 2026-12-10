import { applyUrlFor, fillable, parseAtsUrl } from './ats';
import { BOARDS, BOARD_SITES } from './kinds';
import { saysRemote } from './target';
import { xmlAll, xmlOne, xmlValue } from './xml';
import type { Board, BoardAts, Posting } from './types';

// How each site's public job board is asked, and how its answer becomes postings. Pure: no request is made here.

export { BOARD_SITES };

export const boardId = (ats: BoardAts, token: string) => `${ats}:${token.toLowerCase()}`;

// What a link to a site's own API has in the place of the board name.
// Asking a site for a board that does not exist is what gets Sobot throttled (Workable), so nothing doubtful is taken for a board.
const NOT_BOARDS: Partial<Record<BoardAts, string[]>> = { greenhouse: ['v1'], workable: ['api'], smartrecruiters: ['v1', 'external-referrals', 'oneclick-ui'], recruitee: ['www', 'app', 'api', 'auth', 'help', 'support', 'docs', 'careers', 'status'], teamtailor: ['www', 'app', 'api', 'support', 'partner', 'docs', 'blog'], personio: ['www'] };

// What a real board name looks like. Greenhouse, Lever and Workable name a board with one word, and that word goes into apply addresses as it is.
// Lever has names with an ampersand ("ada&grace"), which means nothing in the path of an address.
const NOT_PLAIN = /[^A-Za-z0-9._&-]/;
// Ashby uses the company's name as typed ("Young Co", "young.example"), and every Ashby address is built with encodeURIComponent.
// So spaces and other signs are fine, but nothing that means something in an address and nothing invisible (line breaks, control and direction marks).
// An escape left in a name ("acme%2Dbikes") means it was not read right.
const NOT_ASHBY = /[/\\?#%\p{C}\p{Zl}\p{Zp}]/u;

/** Is this board name safe to put into a request address? At most 100 characters, a letter or digit first (so never "." or ".."), no space at the ends. */
// A name that becomes the start of a host (acme.recruitee.com): letters, digits and hyphens only, as in any host name.
const HOST_PART = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

// A Workday board: the company, its data centre and its job site, as in acme.wd5.myworkdayjobs.com/careers.
const WORKDAY_BOARD = /^[a-z0-9][a-z0-9_-]{0,60}\.wd\d{1,4}\/[a-z0-9][a-z0-9_-]{0,60}$/i;

export const tokenOk = (ats: BoardAts, token: string) =>
  ats === 'workday' ? WORKDAY_BOARD.test(token) : tokenOkPlain(ats, token);

const tokenOkPlain = (ats: BoardAts, token: string) =>
  (!BOARDS[ats].inHost || HOST_PART.test(token)) &&
  token.length <= 100 && /^[\p{L}\p{N}]/u.test(token) && token === token.trim() && !(ats === 'ashby' ? NOT_ASHBY : NOT_PLAIN).test(token);

/** May this name be asked for as a board of this site? The right shape, and not a word of the site's own addresses. For a name from a link and for one typed by hand. */
export const boardNameOk = (ats: BoardAts, token: string) => tokenOk(ats, token) && !NOT_BOARDS[ats]?.includes(token.toLowerCase());

/** A board named by any job or board link (uses parseAtsUrl). Only the four sites, only with a real board name. */
export function boardFromUrl(url: string): { ats: BoardAts; token: string; eu?: boolean } | undefined {
  const r = parseAtsUrl(url);
  const ats = BOARD_SITES.find((a) => a === r?.ats);
  const token = r?.token?.trim();
  if (!ats || !token || !boardNameOk(ats, token)) return undefined;
  return r?.eu ? { ats, token, eu: true } : { ats, token };
}

/** True where only the first page of a list is ever read (Workday): its newest postings. */
export const firstPageOnly = (ats: BoardAts): boolean => !!BOARDS[ats].firstPage;

/** True where the board answers in XML (Teamtailor, Personio): the answer's text goes to the parser as it is. */
export const answersXml = (ats: BoardAts): boolean => !!BOARDS[ats].xml;

/** Where a Workday board is asked: the company's own host, and the path of its job site. */
const workdayBase = (token: string) => {
  const [host, site] = token.toLowerCase().split('/');
  return `https://${host}.myworkdayjobs.com/wday/cxs/${host.split('.')[0]}/${site}`;
};

/** What is sent with the request for a list, where the site wants the question in the body (Workday). Nothing for a plain address. */
export function listBody(b: Pick<Board, 'ats'>, from = 0): unknown {
  return b.ats === 'workday' ? { appliedFacets: {}, limit: BOARDS.workday.page, offset: from, searchText: '' } : undefined;
}

/** How many postings one request brings where a list comes in pages; nothing where the whole list comes at once. */
export const pageSize = (ats: BoardAts): number | undefined => BOARDS[ats].page;

/** Address of the board's list of postings. `from`: how many postings to pass over, where the list comes in pages. */
export function listUrl(b: Pick<Board, 'ats' | 'token' | 'eu'>, from = 0): string {
  const t = encodeURIComponent(b.token);
  switch (b.ats) {
    case 'greenhouse':
      // Without content=true the list is about 50 times smaller; the text is read per posting (detailUrl).
      return `https://boards-api.greenhouse.io/v1/boards/${t}/jobs?pay_transparency=true`;
    case 'lever':
      return `https://api.${b.eu ? 'eu.' : ''}lever.co/v0/postings/${t}?mode=json`;
    case 'ashby':
      return `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`;
    case 'workable':
      return `https://apply.workable.com/api/v1/widget/accounts/${t}?details=true`;
    case 'workday':
      // Asked with listBody(): newest first, 20 at a time.
      return `${workdayBase(b.token)}/jobs`;
    case 'recruitee':
      return `https://${b.token.toLowerCase()}.recruitee.com/api/offers/`;
    case 'gem':
      return `https://api.gem.com/job_board/v0/${t}/job_posts/`;
    case 'rippling':
      return `${RIPPLING}/${t}/jobs`;
    case 'teamtailor':
      // Newest first, 100 at a time. The feed does not say how many postings there are: a full page means there may be more.
      return `https://${b.token.toLowerCase()}.teamtailor.com/jobs.rss?per_page=${BOARDS.teamtailor.page}${from ? `&offset=${from}` : ''}`;
    case 'personio':
      // The text comes in the language that is asked for, and only where the company wrote it in that language.
      return `https://${b.token.toLowerCase()}.jobs.personio.com/xml?language=en`;
    case 'smartrecruiters':
      // Newest first, at most 100 at a time.
      return `https://api.smartrecruiters.com/v1/companies/${t}/postings?limit=${BOARDS.smartrecruiters.page}&offset=${from}`;
  }
}

const RIPPLING = 'https://api.rippling.com/platform/api/ats/v1/board';

/** Address of one posting with its text; only where the list has no text (Greenhouse, SmartRecruiters, Rippling, Workday). */
export function detailUrl(b: Pick<Board, 'ats' | 'token'>, jobId: string): string | undefined {
  if (b.ats === 'rippling') return `${RIPPLING}/${encodeURIComponent(b.token)}/jobs/${encodeURIComponent(jobId)}`;
  if (b.ats === 'workday') return `${workdayBase(b.token)}/job/${encodeURIComponent(jobId)}`;
  if (b.ats === 'smartrecruiters') return `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(b.token)}/postings/${encodeURIComponent(jobId)}`;
  if (b.ats !== 'greenhouse') return undefined;
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(b.token)}/jobs/${encodeURIComponent(jobId)}?pay_transparency=true`;
}

/** False where the list is read without descriptions (Greenhouse, SmartRecruiters). */
export const listHasText = (ats: BoardAts) => BOARDS[ats].text;

/** A description as plain text: tags out, a new line where a block ends. */
export function strip(html: string | undefined): string {
  // Anything but text (a number, a list) in the place of a description is no description, not a reason to fail the whole board.
  if (!html || typeof html !== 'string') return '';
  const unescaped = html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return unescaped
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    // Signs written as numbers ("&#xa0;", "&#8217;"), as SmartRecruiters does. One that is no sign stays as written.
    .replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (all, n: string) => {
      const code = n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
    })
    .replace(/ /g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const BAD = 'unexpected answer';

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** A web address from a site's answer, only when it is one: it ends up as a link a person clicks. */
const web = (v: unknown): string | undefined => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : undefined);
const when = (v: unknown): number | undefined => (typeof v === 'string' && Date.parse(v)) || undefined;

/** The rows that have an id and a title, each id once (the first row wins). A list where no row has them is a changed format, not a board without jobs. */
function rows(list: unknown[], id: string, title: string): any[] {
  const seen = new Set<string>();
  const good = list.filter((x: any) => {
    if (!x || !(typeof x[id] === 'string' || typeof x[id] === 'number') || x[id] === '' || !text(x[title]) || seen.has(String(x[id]))) return false;
    seen.add(String(x[id]));
    return true;
  });
  if (list.length && !good.length) throw new Error(BAD);
  return good;
}

/** Every place a posting names, the main one first, without repeats. */
function places(...names: unknown[]): string | undefined {
  return [...new Set(names.map(text).filter(Boolean))].join('; ') || undefined;
}

// True or nothing, never false: a place without the word says nothing either way (remote Greenhouse jobs are often located "United States").
const placeRemote = (location: string | undefined): true | undefined => (/\bremote\b/i.test(location ?? '') ? true : undefined);

/** What the site's own workplace field says (Lever: remote, hybrid, onsite, unspecified; Ashby: Remote, Hybrid, OnSite or nothing). Where it says nothing, the place does. */
function remoteFrom(kind: unknown, location: string | undefined): boolean | undefined {
  const k = typeof kind === 'string' ? kind.toLowerCase().replace(/[^a-z]/g, '') : '';
  if (k === 'remote') return true;
  if (k === 'hybrid' || k === 'onsite') return false;
  return placeRemote(location);
}

/** "$120,000 - $150,000 USD", or nothing without a figure. */
function payText(min: unknown, max: unknown, currency: unknown, per = ''): string | undefined {
  const cur = text(currency)?.toUpperCase() ?? '';
  const amounts = [min, max].map(Number).filter((n) => Number.isFinite(n) && n > 0).map((n) => `${cur === 'USD' ? '$' : ''}${Math.round(n).toLocaleString('en-US')}`);
  if (!amounts.length) return undefined;
  return [[...new Set(amounts)].join(' - '), cur, per].filter(Boolean).join(' ');
}

const onGreenhouse = (url: string) => {
  try {
    return /(^|\.)greenhouse\.io$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

function greenhouse(x: any, token: string): Posting {
  const id = String(x.id);
  const hosted = applyUrlFor('greenhouse', token, id);
  const own = web(x.absolute_url);
  // Many boards send people on to the company's own site, where Sobot has no form filler. Then that page is where one applies,
  // and the job waits for the person. The form on Greenhouse is only taken when the posting itself lives there.
  const applyUrl = own && !onGreenhouse(own) ? own : hosted;
  const location = text(x.location?.name);
  // Only the date it first went live. updated_at moves with every edit, and for hundreds of postings at once.
  const postedAt = when(x.first_published);
  const pay = (Array.isArray(x.pay_input_ranges) ? x.pay_input_ranges : []).map((r: any) => payText(r?.min_cents / 100, r?.max_cents / 100, r?.currency_type)).find(Boolean);
  return {
    id,
    title: x.title.trim(),
    url: own ?? hosted,
    applyUrl,
    location,
    remote: placeRemote(location),
    postedAt,
    postedKind: postedAt ? 'first' : undefined,
    salary: pay,
  };
}

function lever(x: any, token: string, eu?: boolean): Posting {
  const id = String(x.id);
  const built = applyUrlFor('lever', token, id);
  // The site's own address is right for EU boards and keeps the board's spelling.
  const applyUrl = web(x.applyUrl) && fillable(x.applyUrl) ? x.applyUrl : eu ? built.replace('//jobs.lever.co/', '//jobs.eu.lever.co/') : built;
  const c = x.categories ?? {};
  const location = places(c.location, ...(Array.isArray(c.allLocations) ? c.allLocations : []));
  const lists = (Array.isArray(x.lists) ? x.lists : []).map((l: any) => `${l?.text ?? ''}\n${strip(l?.content)}`.trim());
  const postedAt = typeof x.createdAt === 'number' && x.createdAt > 0 ? x.createdAt : undefined;
  const pay = x.salaryRange ?? {};
  return {
    id,
    title: x.text.trim(),
    url: web(x.hostedUrl) ?? applyUrl,
    applyUrl,
    location,
    remote: remoteFrom(x.workplaceType, location),
    description: [x.descriptionPlain, ...lists, x.additionalPlain].filter(Boolean).join('\n\n') || undefined,
    postedAt,
    postedKind: postedAt ? 'created' : undefined,
    // "per-year-salary" -> "per year"
    salary: payText(pay.min, pay.max, pay.currency, text(pay.interval)?.replace(/-(salary|wage)$/, '').replace(/-/g, ' ')),
    department: text(c.team),
  };
}

function ashby(x: any, token: string): Posting {
  const id = String(x.id);
  // The site's own address carries the board's real spelling ("YoungCo"), which the token may not.
  const applyUrl = web(x.applyUrl) && fillable(x.applyUrl) ? x.applyUrl : applyUrlFor('ashby', token, id);
  const location = places(x.location, ...(Array.isArray(x.secondaryLocations) ? x.secondaryLocations.map((l: any) => l?.location) : []));
  const postedAt = when(x.publishedAt);
  return {
    id,
    title: x.title.trim(),
    url: web(x.jobUrl) ?? applyUrl,
    applyUrl,
    location,
    // Not isRemote: Ashby sets it for hybrid jobs too.
    remote: remoteFrom(x.workplaceType, location),
    description: text(x.descriptionPlain) ?? (strip(x.descriptionHtml) || undefined),
    postedAt,
    postedKind: postedAt ? 'last' : undefined,
    salary: text(x.compensation?.compensationTierSummary),
    department: text(x.department),
  };
}

function workable(x: any, token: string): Posting {
  const id = String(x.shortcode);
  const applyUrl = applyUrlFor('workable', token, id);
  const postedAt = when(x.published_on);
  return {
    id,
    title: x.title.trim(),
    url: web(x.url) ?? applyUrl,
    applyUrl,
    location: [x.city, x.state, x.country].map(text).filter(Boolean).join(', ') || undefined,
    remote: x.telecommuting === true,
    description: strip(x.description) || undefined,
    postedAt,
    postedKind: postedAt ? 'day' : undefined,
    department: text(x.department),
  };
}

const DAY = 86_400_000;
/** Workday says when a posting came as "Posted Today", "Posted Yesterday", "Posted 3 Days Ago" or "Posted 30+ Days Ago": the start of that day. */
function postedOn(v: unknown, now: number): number | undefined {
  const said = typeof v === 'string' ? v.toLowerCase() : '';
  const days = /today/.test(said) ? 0 : /yesterday/.test(said) ? 1 : Number(said.match(/(\d+)\+?\s+days?\s+ago/)?.[1] ?? NaN);
  return Number.isFinite(days) ? Math.floor((now - days * DAY) / DAY) * DAY : undefined;
}

const workdayRemote = (kind: unknown, location: string | undefined) => remoteFrom(kind, location);

/** The posting's name in its address: the last part of the path ("Engineer_R123"). Workday itself calls it the posting's id. */
const workdayId = (path: unknown): string | undefined => {
  const last = typeof path === 'string' ? path.split('/').filter(Boolean).pop() : undefined;
  if (!last) return undefined;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

function workday(x: any, token: string, now: number): Posting {
  const id = String(x.id);
  const url = applyUrlFor('workday', token.toLowerCase(), id);
  const location = text(x.locationsText) ?? text(x.location);
  // The posting's own answer has the day; the list only says how many days ago.
  const postedAt = when(x.startDate) ?? postedOn(x.postedOn, now);
  return {
    id,
    title: x.title.trim(),
    url: web(x.externalUrl) ?? url,
    applyUrl: url,
    location,
    remote: workdayRemote(x.remoteType, location),
    postedAt,
    postedKind: postedAt ? 'day' : undefined,
  };
}

// Recruitee writes "2026-11-09 15:11:23 UTC".
const whenUtc = (v: unknown): number | undefined => (typeof v === 'string' ? when(v.trim().replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/, '$1T$2Z')) : undefined);

function recruitee(x: any, token: string): Posting {
  // The word in the posting's address names it, in a link from anywhere; the number is the fallback.
  const id = text(x.slug) ?? String(x.id);
  const page = applyUrlFor('recruitee', token, id).replace(/\/c\/new$/, '');
  const location = text(x.location) ?? ([x.city, x.state_name, x.country].map(text).filter(Boolean).join(', ') || undefined);
  const postedAt = whenUtc(x.published_at) ?? whenUtc(x.created_at);
  return {
    id,
    title: x.title.trim(),
    url: web(x.careers_url) ?? page,
    applyUrl: web(x.careers_apply_url) ?? `${page}/c/new`,
    location,
    // Three yes-or-no answers; a mix of office and home is not remote.
    remote: x.remote === true && x.hybrid !== true && x.on_site !== true ? true : x.hybrid === true || x.on_site === true || x.remote === false ? false : placeRemote(location),
    description: [strip(x.description), strip(x.requirements)].filter(Boolean).join('\n\n') || undefined,
    postedAt,
    postedKind: postedAt ? 'last' : undefined,
    salary: payText(x.salary?.min, x.salary?.max, x.salary?.currency, text(x.salary?.period) ? `per ${text(x.salary.period)}` : ''),
    department: text(x.department),
  };
}

function gem(x: any, token: string): Posting {
  const id = String(x.id);
  const url = applyUrlFor('gem', token, id);
  const location = places(x.location?.name, ...(Array.isArray(x.offices) ? x.offices.map((o: any) => o?.name) : []));
  const kind = typeof x.location_type === 'string' ? x.location_type.toLowerCase() : '';
  const postedAt = when(x.first_published_at);
  return {
    id,
    title: x.title.trim(),
    url: web(x.absolute_url) ?? url,
    applyUrl: url,
    location,
    // The type is often left at "in office" on a posting whose place says remote: the place wins when it says so.
    remote: kind === 'remote' || placeRemote(location) ? true : kind === 'in_office' || kind === 'hybrid' ? false : undefined,
    description: text(x.content_plain) ?? (strip(x.content) || undefined),
    postedAt,
    postedKind: postedAt ? 'first' : undefined,
    department: text(x.departments?.[0]?.name),
  };
}

/** Rippling lists a job once per place it is open in; `spots` are the places of all its rows. The date comes only with the single posting. */
function rippling(x: any, token: string, spots: unknown[] = []): Posting {
  const id = String(x.uuid);
  const url = applyUrlFor('rippling', token, id);
  const named = [...spots, ...(Array.isArray(x.workLocations) ? x.workLocations : []), x.workLocation?.label].map((p) => (typeof p === 'string' ? p : p?.label));
  // A job open in every state names them all: the first few say enough.
  const location = places(...[...new Set(named.map(text).filter(Boolean))].slice(0, 6));
  const postedAt = when(x.createdOn);
  return {
    id,
    title: x.name.trim(),
    url,
    applyUrl: url,
    location,
    remote: placeRemote(named.map(text).filter(Boolean).join('; ')),
    postedAt,
    postedKind: postedAt ? 'created' : undefined,
    department: text(x.department?.label) ?? text(x.department?.name),
  };
}

/** One `<item>` of a Teamtailor feed. The number in the posting's address names it. */
function teamtailor(item: string, token: string): Posting | undefined {
  const link = web(xmlOne(item, 'link'));
  const id = link?.match(/\/jobs\/(\d+)/)?.[1];
  const title = xmlOne(item, 'title');
  if (!id || !title) return undefined;
  const url = applyUrlFor('teamtailor', token.toLowerCase(), id);
  const spots = xmlAll(item, 'tt:location').map((l) => [...new Set([xmlOne(l, 'tt:city') ?? xmlOne(l, 'tt:name'), xmlOne(l, 'tt:country')].filter(Boolean))].join(', '));
  const location = places(...[...new Set(spots.filter(Boolean))].slice(0, 6));
  // "fully" is remote; "hybrid" and "onsite" are not; "none" and "temporary" say nothing either way.
  const kind = xmlOne(item, 'remoteStatus')?.toLowerCase();
  const postedAt = when(xmlOne(item, 'pubDate'));
  return {
    id,
    title,
    // The feed's own link: a company with its own address for its job site keeps it.
    url: link ?? url,
    applyUrl: link ?? url,
    location,
    remote: kind === 'fully' ? true : kind === 'hybrid' || kind === 'onsite' ? false : placeRemote(location),
    description: strip(xmlOne(item, 'description')) || undefined,
    postedAt,
    // The feed does not say whether the date moves when a posting is edited.
    postedKind: postedAt ? 'last' : undefined,
    department: xmlOne(item, 'tt:department'),
  };
}

/** One `<position>` of a Personio board. */
function personio(pos: string, token: string): Posting | undefined {
  const id = xmlOne(pos, 'id');
  // The posting's own name: the first `<name>` that is not inside the parts of its text.
  const title = xmlOne(pos.replace(/<jobDescriptions>[\s\S]*?<\/jobDescriptions>/, ''), 'name');
  if (!id || !/^\d+$/.test(id) || !title) return undefined;
  const url = applyUrlFor('personio', token.toLowerCase(), id);
  const location = places(...xmlAll(pos, 'office').map(xmlValue).slice(0, 6));
  const parts = xmlAll(pos, 'jobDescription').map((d) => [xmlOne(d, 'name'), strip(xmlOne(d, 'value'))].filter(Boolean).join('\n'));
  const postedAt = when(xmlOne(pos, 'createdAt'));
  return {
    id,
    title,
    url,
    applyUrl: url,
    location,
    remote: placeRemote(location),
    description: parts.filter(Boolean).join('\n\n') || undefined,
    postedAt,
    postedKind: postedAt ? 'created' : undefined,
    department: xmlOne(pos, 'department'),
  };
}

/** The postings that could be read, each id once. Blocks of which none could be read are a changed format, not a board without jobs. */
function readBlocks(blocks: string[], read: (block: string) => Posting | undefined): Posting[] {
  const seen = new Set<string>();
  const good = blocks.map(read).filter((p): p is Posting => !!p && !seen.has(p.id) && !!seen.add(p.id));
  if (blocks.length && !good.length) throw new Error(BAD);
  return good;
}

function smartrecruiters(x: any, token: string): Posting {
  const id = String(x.id);
  const at = x.location ?? {};
  const url = applyUrlFor('smartrecruiters', token, id);
  const location = text(at.fullLocation) ?? ([at.city, at.region, typeof at.country === 'string' ? at.country.toUpperCase() : undefined].map(text).filter(Boolean).join(', ') || undefined);
  const postedAt = when(x.releasedDate);
  return {
    id,
    title: x.name.trim(),
    // The address with the posting's number works without the words the site adds after it.
    url,
    applyUrl: url,
    location,
    // The site says both: remote, or a mix of office and home, which is not remote.
    remote: at.remote === true ? true : at.hybrid === true || at.remote === false ? false : placeRemote(location),
    postedAt,
    postedKind: postedAt ? 'released' : undefined,
    department: text(x.department?.label),
  };
}

/**
 * Turn a site's answer into postings. Throws when the answer does not have the expected shape, so a broken answer is never read as "no jobs".
 * `total`: how many postings the site says the board has, where the answer is one page of them.
 */
export function parseList(ats: BoardAts, body: unknown, token: string, eu?: boolean, now: number = Date.now()): { name?: string; postings: Posting[]; total?: number } {
  const b = body as any;
  if (ats === 'teamtailor') {
    if (typeof body !== 'string' || !/<rss[\s>]/i.test(body.slice(0, 3000))) throw new Error(BAD);
    // The feed's own title, in front of the first posting, is the company's name.
    return { name: xmlOne(body.split(/<item[\s>]/)[0], 'title'), postings: readBlocks(xmlAll(body, 'item'), (x) => teamtailor(x, token)) };
  }
  if (ats === 'personio') {
    if (typeof body !== 'string' || !/<workzag-jobs[\s>/]/i.test(body.slice(0, 3000))) throw new Error(BAD);
    return { postings: readBlocks(xmlAll(body, 'position'), (x) => personio(x, token)) };
  }
  if (ats === 'workday') {
    if (!Array.isArray(b?.jobPostings) || typeof b.total !== 'number') throw new Error(BAD);
    // The name of the company as its address has it: the list itself does not say.
    const named = b.jobPostings.map((x: any) => (x && typeof x === 'object' ? { ...x, id: workdayId(x.externalPath) } : x));
    return { name: token.split('.')[0], postings: rows(named, 'id', 'title').map((x) => workday(x, token, now)), total: b.total };
  }
  if (ats === 'smartrecruiters') {
    if (!Array.isArray(b?.content) || typeof b.totalFound !== 'number') throw new Error(BAD);
    return { name: text(b.content[0]?.company?.name), postings: rows(b.content, 'id', 'name').map((x) => smartrecruiters(x, token)), total: b.totalFound };
  }
  if (ats === 'lever') {
    if (!Array.isArray(b)) throw new Error(BAD);
    return { postings: rows(b, 'id', 'text').map((x) => lever(x, token, eu)) };
  }
  if (ats === 'gem') {
    if (!Array.isArray(b)) throw new Error(BAD);
    return { postings: rows(b, 'id', 'title').map((x) => gem(x, token)) };
  }
  if (ats === 'rippling') {
    if (!Array.isArray(b)) throw new Error(BAD);
    // One row per place: the places of a job's rows are put together, and the job counts once.
    const spots = new Map<string, unknown[]>();
    for (const x of b) if (x && typeof x.uuid === 'string') spots.set(x.uuid, [...(spots.get(x.uuid) ?? []), x.workLocation?.label]);
    return { postings: rows(b, 'uuid', 'name').map((x) => rippling(x, token, spots.get(x.uuid))) };
  }
  if (ats === 'recruitee') {
    if (!Array.isArray(b?.offers)) throw new Error(BAD);
    const open = rows(b.offers, 'id', 'title').filter((x) => x.status === undefined || x.status === 'published');
    return { name: text(open[0]?.company_name), postings: open.map((x) => recruitee(x, token)) };
  }
  if (!Array.isArray(b?.jobs)) throw new Error(BAD);
  switch (ats) {
    case 'greenhouse':
      return { name: text(b.jobs[0]?.company_name), postings: rows(b.jobs, 'id', 'title').map((x) => greenhouse(x, token)) };
    case 'ashby':
      return { postings: rows(b.jobs, 'id', 'title').filter((x) => x.isListed !== false).map((x) => ashby(x, token)) };
    case 'workable':
      return { name: text(b.name), postings: rows(b.jobs, 'shortcode', 'title').map((x) => workable(x, token)) };
  }
}

/** One posting with its text, from a site whose list has none. */
export function parseDetail(ats: BoardAts, body: unknown, token: string, now: number = Date.now()): Posting {
  if (ats === 'workday') {
    const info = (body as any)?.jobPostingInfo;
    const [x] = rows([info && typeof info === 'object' ? { ...info, id: text(info.jobPostingId) ?? workdayId(info.externalUrl) } : info], 'id', 'title');
    return { ...workday(x, token, now), description: strip(x.jobDescription) || undefined };
  }
  if (ats === 'smartrecruiters') {
    const [x] = rows([body], 'id', 'name');
    const parts = x.jobAd?.sections ?? {};
    // The company's words about itself come last: the job's own text is what a fit is judged on.
    const description = [parts.jobDescription, parts.qualifications, parts.additionalInformation, parts.companyDescription].map((s: any) => strip(s?.text)).filter(Boolean).join('\n\n');
    return { ...smartrecruiters(x, token), description: description || undefined };
  }
  if (ats === 'rippling') {
    const [x] = rows([body], 'uuid', 'name');
    const d = x.description;
    // The job's own text first; the company's words about itself come last.
    const description = (typeof d === 'string' ? [d] : [d?.role, d?.company]).map((s) => strip(s)).filter(Boolean).join('\n\n');
    return { ...rippling(x, token), description: description || undefined };
  }
  const [x] = rows([body], 'id', 'title');
  return { ...greenhouse(x, token), description: strip(x.content) || undefined, department: text(x.departments?.[0]?.name) };
}

/** Fill `remote` from the text when the site did not say. */
export function withRemote(p: Posting): Posting {
  if (p.remote !== undefined || !p.description) return p;
  return { ...p, remote: saysRemote(`${p.description.slice(0, 3000)}\n${p.location ?? ''}`) };
}
