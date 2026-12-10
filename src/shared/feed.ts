/**
 * The feed's scheduler: which board is read when, what a site's answer means, and how a site that refuses is left alone.
 * Everything here is a decision on plain data. The time (and the dice) come in as arguments, so each case has an exact unit test.
 * The rule behind all of it: a read that did not work changes nothing, and a site that says no is not asked again until its pause is over.
 */
import { jobKeys } from './ats';
import { BOARDS, BOARD_ALT, BOARD_SITES, boardSiteOf, siteName, type BoardSite } from './kinds';
import { abroadPlace, mayFit, misfit, titleMisfit, type Misfit, type Rules } from './target';
import type { Board, BoardAts, FeedPace, FeedRun, FeedSkip, HostState, Job, Posting, Seen, Settings, Tier } from './types';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** One value for each board system, from the table in kinds.ts. */
function perSite<T>(of: (b: BoardSite, ats: BoardAts) => T): Record<BoardAts, T> {
  return Object.fromEntries(BOARD_SITES.map((ats) => [ats, of(BOARDS[ats], ats)])) as Record<BoardAts, T>;
}

export const FEED = {
  /** How long one round works. The timer fires every minute, so a round plus one request's time-out still ends before the next. */
  windowMs: 40_000,
  /** One request. */
  timeoutMs: 15_000,
  /** Time between two requests to one site. Polite starting numbers, not limits the sites publish. */
  gapMs: { gentle: perSite((b) => b.gapMs.gentle), normal: perSite((b) => b.gapMs.normal), fast: perSite((b) => b.gapMs.fast) } as Record<FeedPace, Record<BoardAts, number>>,
  /** How often a board of each group is read. */
  every: { hot: 2 * MIN, warm: 15 * MIN, cold: DAY, parked: 14 * DAY } as Record<'hot' | 'warm' | 'cold' | 'parked', number>,
  /** One board is never read more often than this. */
  minEvery: perSite((b) => b.minEvery),
  hotDays: 14,
  warmDays: 90,
  backlogDays: 7,
  /** The first pause after a site refuses. */
  pauseMs: perSite((b) => b.pauseMs),
  pauseMaxMs: 6 * HOUR,
  /** The pause after a bot check. */
  botPauseMs: 6 * HOUR,
  /** This long without a refusal and the next one counts as a first one again. */
  cleanMs: 6 * HOUR,
  /** A board the site does not know is asked for once more after this long. */
  goneRetryMs: DAY,
  /** The longest wait that failed reads add to a board. */
  failMaxMs: DAY,
  skipsKept: 200,
  scoreTries: 3,
  /** Postings of one board that wait for their own read (a site whose list has no text). More than this at once and the oldest are left out. */
  todoMax: 40,
  /** A posting whose own read failed in this many rounds in a row is left out. */
  todoTries: 3,
  /** A list that comes in pages is read whole up to this many pages. A longer one is known by its first page, the newest postings. */
  pagesMax: 5,
  /** Ids remembered for a board that is known by its first page only. */
  partialIds: 2000,
};

/** The longest a site's own "retry after" is believed. */
const RETRY_AFTER_MAX = DAY;

/** Time between two requests to a site at this pace. A pace the table does not have (a setting from a damaged backup) reads as the slowest one. */
export const gapFor = (ats: BoardAts, pace: FeedPace): number => {
  const gap = (FEED.gapMs[pace] ?? FEED.gapMs.gentle)[ats];
  return Math.max(BOARDS[ats].minGapMs ?? 0, gap);
};

/** Requests one site gets in one round. */
export const slotsFor = (ats: BoardAts, pace: FeedPace, windowMs: number = FEED.windowMs): number => Math.max(1, Math.floor(windowMs / gapFor(ats, pace)));

const two = (n: number) => String(n).padStart(2, '0');

/** The local day as YYYY-MM-DD: counters start again at the person's midnight. */
export const dayOf = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

export interface Diff {
  /** Ids the last read did not know (on a first read: all of them). */
  fresh: string[];
  /** Ids that were missing once and are listed again. */
  back: string[];
  /** Ids missing from two successful reads in a row: taken down. */
  closed: string[];
  /** The lists to store on the board. */
  ids: string[];
  gone1: string[];
  /** The list of postings is not the one of the last read. Closures can come without it: a "not changed" answer confirms them. */
  changed: boolean;
}

/**
 * Compare a successful read with the one before. `listed`: the ids now listed, or undefined when the site answered "not changed" (304).
 * A posting counts as taken down only when it is missing twice in a row, because lists sometimes lose a posting for one read.
 * Call it only after a read that worked: a failed read must leave both lists as they are.
 */
export function diffBoard(b: Pick<Board, 'ids' | 'gone1'>, listed: string[] | undefined): Diff {
  if (!listed) return { fresh: [], back: [], closed: [...b.gone1], ids: [...b.ids], gone1: [], changed: false };
  const ids = [...new Set(listed)];
  const now = new Set(ids);
  const before = new Set(b.ids);
  const missing = new Set(b.gone1);
  const fresh = ids.filter((id) => !before.has(id) && !missing.has(id));
  const back = ids.filter((id) => !before.has(id) && missing.has(id));
  const gone1 = b.ids.filter((id) => !now.has(id));
  const closed = b.gone1.filter((id) => !now.has(id));
  return { fresh, back, closed, ids, gone1, changed: fresh.length + back.length + gone1.length > 0 };
}

/**
 * Compare a read that saw only the newest part of a list (a board too long to read whole) with what is known. What it lists and Sobot
 * has not seen is new. Nothing is closed by not being there: an older posting is simply not on the first page. The ids already known are kept,
 * the newest first, up to `cap`.
 */
export function diffPartial(b: Pick<Board, 'ids' | 'gone1'>, listed: string[], cap: number = FEED.partialIds): Diff {
  const ids = [...new Set(listed)];
  const now = new Set(ids);
  const known = [...b.ids, ...b.gone1];
  const before = new Set(known);
  const fresh = ids.filter((id) => !before.has(id));
  return { fresh, back: [], closed: [], ids: [...ids, ...known.filter((id) => !now.has(id))].slice(0, Math.max(cap, ids.length)), gone1: [], changed: fresh.length > 0 };
}

/**
 * Which group a board is read in, from what Sobot itself saw. The order matters: a board the person stopped stays off even when followed,
 * a followed board is read often however large it is, and a large board is parked even when one of its jobs matched.
 * `why` is always in the answer (undefined when the board is neither off nor parked), so spreading it over a board clears an old reason.
 */
export function tierOf(
  b: Pick<Board, 'pinned' | 'why' | 'readAt' | 'matchAt' | 'fit' | 'open' | 'startup'>,
  f: { now: number; maxOpen: number; reposter?: boolean },
): { tier: Tier; why?: Board['why'] } {
  if (b.why === 'gone' || b.why === 'stopped') return { tier: 'off', why: b.why };
  if (b.pinned) return { tier: 'hot', why: undefined };
  if (b.readAt === undefined) return { tier: 'new', why: undefined };
  if (f.reposter) return { tier: 'parked', why: 'reposts' };
  if ((b.open ?? 0) > f.maxOpen) return { tier: 'parked', why: 'large' };
  const sinceMatch = b.matchAt === undefined ? Infinity : f.now - b.matchAt;
  if (sinceMatch <= FEED.hotDays * DAY) return { tier: 'hot', why: undefined };
  // A known startup is read often even before it lists a job that fits: its next posting is the one to be early for.
  if ((b.fit ?? 0) > 0 || sinceMatch <= FEED.warmDays * DAY || b.startup) return { tier: 'warm', why: undefined };
  return { tier: 'cold', why: undefined };
}

/**
 * When to read a board next. Always counted from now, never from the old due time, so a browser that slept does not catch up in a burst.
 * The interval moves 10 percent either way so boards do not line up, but never under the site's `minEvery`. Each failed read in a row doubles it, up to `failMaxMs`.
 * A never-read board is due now (once its first read failed it waits like a hot board); a board that is off has no time.
 */
export function nextDue(b: Pick<Board, 'ats' | 'tier' | 'fails'>, now: number, rand: () => number = Math.random): number | undefined {
  if (b.tier === 'off') return undefined;
  const fails = Math.max(0, b.fails || 0);
  if (b.tier === 'new' && !fails) return now;
  const least = FEED.minEvery[b.ats];
  // A never-read board has no interval of its own; once its first read failed it waits like a hot board.
  const base = Math.max(FEED.every[b.tier === 'new' ? 'hot' : b.tier], least);
  // Failing never makes a slow board come round sooner: the cap only limits what the doubling adds.
  const wait = fails ? Math.max(base, Math.min(base * 2 ** fails, FEED.failMaxMs)) : base;
  return Math.round(now + Math.max(wait * (0.9 + 0.2 * rand()), least));
}

/** Two rows of one board count as one: compared by `id` when the item has one, else by the item itself. */
const sameAs = (x: unknown): unknown => (typeof x === 'object' && x !== null && 'id' in x ? (x as { id: unknown }).id : x);

/**
 * Which boards one lane reads this round, in the order to read them. `slots`: requests the lane may start.
 * About 60 percent go to hot boards, 30 percent to warm ones, and 10 percent (at least 1) to the rest: never-read boards first, then slow ones (cold and parked).
 * Never-read boards come first there because a first pass over thousands of them would otherwise wait behind every overdue cold board.
 * Slots a group does not use go to the next group and then back to hot. Never-read boards take at most half the slots,
 * even in an idle lane: a first read is the heaviest request there is. Each list is expected longest overdue first.
 * `nudged`: boards a job site just named. They take up to a fifth of the slots off the top (none in a lane with a single slot),
 * and the shares above are of what is left, so followed boards keep most of every round however many companies are named.
 */
export function planLane<T>(slots: number, due: { hot: T[]; warm: T[]; slow: T[]; fresh: T[]; nudged?: T[] }): T[] {
  const all = Math.max(0, Math.floor(slots));
  if (!all) return [];
  const taken = new Set<unknown>();
  const early: T[] = [];
  let earlyAt = 0;
  const takeEarly = (n: number): number => {
    const from = due.nudged ?? [];
    let left = n;
    while (left > 0 && earlyAt < from.length) {
      const x = from[earlyAt++];
      const key = sameAs(x);
      if (taken.has(key)) continue;
      taken.add(key);
      early.push(x);
      left--;
    }
    return left;
  };
  takeEarly(all > 1 ? Math.max(1, Math.round(all * 0.2)) : 0);
  const total = all - early.length;
  // A lane with a single slot has nothing to share: the hot boards come first.
  const slowShare = total > 1 ? Math.max(1, Math.round(total * 0.1)) : 0;
  const hotShare = Math.min(total - slowShare, Math.max(1, Math.round(total * 0.6)));
  const warmShare = total - slowShare - hotShare;
  const freshMax = Math.max(1, Math.floor(total / 2));

  const picked = { hot: [] as T[], warm: [] as T[], slow: [] as T[], fresh: [] as T[] };
  const at = { hot: 0, warm: 0, slow: 0, fresh: 0 };
  /** Take up to n more from a group; returns the slots left over. */
  const take = (g: keyof typeof picked, n: number): number => {
    let left = g === 'fresh' ? Math.min(n, freshMax - picked.fresh.length) : n;
    const unused = n - left;
    while (left > 0 && at[g] < due[g].length) {
      const x = due[g][at[g]++];
      const key = sameAs(x);
      if (taken.has(key)) continue;
      taken.add(key);
      picked[g].push(x);
      left--;
    }
    return left + unused;
  };

  let spare = take('hot', hotShare);
  spare = take('warm', warmShare + spare);
  spare = take('fresh', slowShare + spare);
  spare = take('slow', spare);
  // Still unused: back to hot, and on down the line once more.
  spare = take('hot', spare);
  spare = take('warm', spare);
  spare = take('fresh', spare);
  spare = take('slow', spare);
  // Nothing else is due: the named boards may have the rest.
  takeEarly(spare);
  return [...picked.hot, ...early, ...picked.warm, ...picked.fresh, ...picked.slow];
}

export type Outcome = 'ok' | 'same' | 'gone' | 'throttled' | 'blocked' | 'failed';

/**
 * What an answer means. status 0: no answer at all (time-out, no network).
 * `ok` is only a 200 that says it is JSON: a web page where a list was expected is a bot check or a login wall, never "no jobs".
 */
export function classify(status: number, contentType?: string | null, challenge?: boolean): Outcome {
  if (challenge) return 'blocked';
  if (status === 200) {
    const type = (contentType ?? '').toLowerCase();
    if (type.includes('json')) return 'ok';
    return type.includes('html') ? 'blocked' : 'failed';
  }
  if (status === 304) return 'same';
  if (status === 404 || status === 410) return 'gone';
  if (status === 429 || status === 503) return 'throttled';
  if (status === 401 || status === 403) return 'blocked';
  return 'failed';
}

const SITE = perSite((_, ats) => siteName(ats));

/** A time of day as the person's clock shows it. A pause never lasts more than a day, so another day is always tomorrow. */
export const clock = (t: number, now: number) => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}${dayOf(t) === dayOf(now) ? '' : ' tomorrow'}`;
};

function pauseReason(ats: BoardAts, o: Outcome, status: number | undefined, until: number, now: number): string {
  const site = SITE[ats];
  const what =
    o === 'throttled'
      ? status === 429
        ? `${site} said too many requests (429).`
        : status === 503
          ? `${site} said it is too busy (503).`
          : `${site} asked Sobot to slow down.`
      : status === 401 || status === 403
        ? `${site} refused the request (${status}).`
        : `${site} showed a check for robots instead of its job list.`;
  return `${what} Sobot waits until ${clock(until, now)} and then tries again.`;
}

/**
 * The host's state after one request. Sets when the next request may start, counts the request under today's local day,
 * and pauses the host when the site refused (throttled or blocked). The pause is Sobot's own: the site's first pause, doubled for each refusal in a row;
 * a bot check pauses `botPauseMs` at once. The site's "retry after" is believed only when it is longer (sites send 0), and never past a day.
 * Counters: a list that was read counts under `ok`, a single posting that was read under `details`, "not changed" under `same`, every other answer under `failed`.
 * After a pause `pausedUntil` stays (in the past) until the strikes clear, so compare it with the time: use `hostWait`.
 * An answer that comes in while a pause runs never ends it or makes it shorter.
 */
export function hostAfter(
  h: HostState | undefined,
  ats: BoardAts,
  o: Outcome,
  now: number,
  x: { gapMs: number; jitterMs?: number; status?: number; retryAfterMs?: number; detail?: boolean },
): HostState {
  const day = dayOf(now);
  const was: HostState = h ?? { nextAt: 0, strikes: 0, day, ok: 0, same: 0, failed: 0, details: 0, cleanSince: now };
  const today = was.day === day;
  const refused = o === 'throttled' || o === 'blocked';
  // The quiet time is counted from the end of the last pause: hours spent paused say nothing about the site.
  const calm = now - Math.max(was.cleanSince, was.pausedUntil ?? 0) >= FEED.cleanMs;
  const strikes = (calm ? 0 : was.strikes) + (refused ? 1 : 0);

  const next: HostState = {
    nextAt: now + x.gapMs + (x.jitterMs ?? 0),
    strikes,
    lastAt: now,
    day,
    ok: today ? was.ok : 0,
    same: today ? was.same : 0,
    failed: today ? was.failed : 0,
    details: today ? was.details : 0,
    cleanSince: refused ? now : was.cleanSince,
  };
  if (x.status !== undefined) next.lastStatus = x.status;
  next[o === 'ok' ? (x.detail ? 'details' : 'ok') : o === 'same' ? 'same' : 'failed'] += 1;

  if (refused) {
    const own = o === 'blocked' ? FEED.botPauseMs : Math.min(FEED.pauseMs[ats] * 2 ** (strikes - 1), FEED.pauseMaxMs);
    const asked = x.retryAfterMs ?? 0;
    const pause = asked > own ? Math.min(asked, RETRY_AFTER_MAX) : own;
    // A pause that already runs and ends later stays, with its reason: a second refusal can make the wait longer, never shorter.
    const until = Math.max(now + pause, was.pausedUntil ?? 0);
    next.pausedUntil = until;
    next.reason = (until > now + pause && was.reason) || pauseReason(ats, o, x.status, until, now);
  } else if (strikes && was.pausedUntil !== undefined) {
    next.pausedUntil = was.pausedUntil;
    // An answer that was still on its way does not end a pause, so the reason for it stays too.
    if (was.pausedUntil > now && was.reason) next.reason = was.reason;
  }
  return next;
}

/** May this host be asked now? How long to wait in ms (0 = now), or 'paused' while the site's pause runs. */
export function hostWait(h: HostState | undefined, now: number): number | 'paused' {
  if (!h) return 0;
  if (h.pausedUntil !== undefined && h.pausedUntil > now) return 'paused';
  return Math.max(0, h.nextAt - now);
}

/**
 * What a failed read does to a board. It never touches `ids` or `gone1`: a read that did not work closes nothing.
 * 'gone' (the site does not know the board): a Workable board is switched off at once, because Workable throttles everybody after requests for boards that do not exist.
 * Elsewhere the first such answer is remembered and the board is asked for once more a day later; that second answer switches it off.
 * One that comes sooner (the person pressed "Check now") changes nothing, and a good read in between makes the next one a first one again.
 * 'failed' (time-out, no network, a server error): one more failure and a doubled wait. It never switches a board off.
 */
export function afterFailure(b: Board, o: 'gone' | 'failed', now: number, error: string, rand?: () => number): Board {
  const next: Board = { ...b, error };
  if (o === 'gone') {
    // A "not found" from before the last good read is old news: the board was there after it.
    const first = b.goneAt !== undefined && !(b.okAt !== undefined && b.okAt > b.goneAt) ? b.goneAt : now;
    next.goneAt = first;
    // The second one only counts a day after the first: two answers from one bad hour of the site must not switch a board off.
    if (b.ats !== 'workable' && now - first < FEED.goneRetryMs) {
      if (b.tier === 'off') delete next.dueAt;
      else next.dueAt = first + FEED.goneRetryMs;
      return next;
    }
    next.tier = 'off';
    next.why = 'gone';
    delete next.dueAt;
    return next;
  }
  next.fails = (b.fails || 0) + 1;
  const dueAt = nextDue(next, now, rand);
  if (dueAt === undefined) delete next.dueAt;
  else next.dueAt = dueAt;
  return next;
}

/** Is a newly seen posting old news? True on a board's first read, or when it is dated more than `backlogDays` before now. Then the time it was found says nothing about its age. */
export function isBacklog(p: Pick<Posting, 'postedAt'>, baseline: boolean, now: number): boolean {
  return baseline || (p.postedAt !== undefined && now - p.postedAt > FEED.backlogDays * DAY);
}

/** Keep a posting found on a first read? A followed board keeps everything; any other board only postings dated within `maxAgeDays`, so a first read of thousands of boards cannot flood the list. No date = not kept. */
export function keepAtBaseline(p: Pick<Posting, 'postedAt'>, pinned: boolean, maxAgeDays: number, now: number): boolean {
  return pinned || (p.postedAt !== undefined && now - p.postedAt <= maxAgeDays * DAY);
}

/**
 * How fast the feed is: whole minutes from posted to seen, over the latest n jobs the feed found after a board's first read
 * whose date is the employer's own and has a time of day (Greenhouse first published, Lever created). Undefined under 3 such jobs.
 * Jobs seen before their date or more than a week after it are left out: such a date was set by hand.
 */
export function lagStats(
  jobs: Pick<Job, 'source' | 'postedAt' | 'postedKind' | 'discoveredAt' | 'backlog'>[],
  n = 50,
): { median: number; p90: number; n: number } | undefined {
  const lags = jobs
    .filter((j) => (j.source === 'watchlist' || j.source === 'board') && !j.backlog && (j.postedKind === 'first' || j.postedKind === 'created'))
    .map((j) => ({ at: j.discoveredAt, lag: j.discoveredAt - (j.postedAt ?? NaN) }))
    .filter((x) => x.lag >= 0 && x.lag <= FEED.backlogDays * DAY)
    .sort((a, b) => b.at - a.at)
    .slice(0, n)
    .map((x) => x.lag / MIN)
    .sort((a, b) => a - b);
  if (lags.length < 3) return undefined;
  const mid = lags.length / 2;
  const median = lags.length % 2 ? lags[Math.floor(mid)] : (lags[mid - 1] + lags[mid]) / 2;
  const p90 = lags[Math.ceil(lags.length * 0.9) - 1];
  return { median: Math.round(median), p90: Math.round(p90), n: lags.length };
}

/** A day's counters, all at 0, for the local day of `now`. */
export const emptyRun = (now: number): FeedRun => ({ at: now, tookMs: 0, day: dayOf(now), fresh: 0, kept: 0, role: 0, place: 0, abroad: 0, large: 0, old: 0, closed: 0, scored: 0 });

/** Today's counters: the stored ones when they are of today's local day, else fresh ones. */
export const runOf = (stored: FeedRun | undefined, now: number): FeedRun => (stored && stored.day === dayOf(now) ? { ...emptyRun(now), ...stored } : emptyRun(now));

/** Add a near miss to the ring, newest first, at most `skipsKept`. A posting is in it once per profile: a new entry replaces the old one. */
export function addSkip(ring: FeedSkip[], s: FeedSkip): FeedSkip[] {
  return [s, ...ring.filter((x) => !(x.url === s.url && x.profileId === s.profileId))].slice(0, FEED.skipsKept);
}

// ---------------------------------------------------------------------------------------------------------------------
// What the engine (background/feed.ts) decides about one answer, one board and one posting. The engine only does the
// requests and the saving; every rule is here, on plain data, with a test.
// ---------------------------------------------------------------------------------------------------------------------

/** A site's "Retry-After" header as a wait in ms: a number of seconds, or a date. Nothing for anything else, and nothing for a time that has passed. */
export function retryAfterMs(header: string | null | undefined, now: number): number | undefined {
  const h = (header ?? '').trim();
  if (!h) return undefined;
  if (/^\d+(\.\d+)?$/.test(h)) return Number(h) * 1000 || undefined;
  const at = Date.parse(h);
  return Number.isFinite(at) && at > now ? at - now : undefined;
}

/**
 * Is a board's trouble worth a line on the Companies page? Yes for a company the person follows or one Sobot learned from a job link.
 * Not for one of the tens of thousands in the public list: many of those closed or moved, and Sobot drops them by itself.
 */
export const problemShown = (b: Pick<Board, 'origin' | 'pinned'>): boolean => !!b.pinned || b.origin !== 'directory';

/**
 * How many postings a board has at least, as far as the pages read so far tell. Most sites say the number with every page.
 * One that does not (Teamtailor) has at least one more than were read when its last page came full.
 */
export const totalAfter = (said: number | undefined, read: number, lastPage: number, size: number | undefined): number =>
  Math.max(said ?? 0, read + (said === undefined && !!size && lastPage >= size ? 1 : 0));

const looksLikePage = (text: string) => /<(!doctype|html)[\s>]/i.test(text.slice(0, 2000));

/** What came back from one request. status 0: nothing came back. `moved`: the answer came from another host than the one asked. */
export interface Answer {
  status: number;
  type?: string | null;
  challenge?: boolean;
  text?: string;
  moved?: boolean;
}

/**
 * What an answer means, with its content when it is a list. On top of `classify`: a 200 that says it is JSON but is not is a check for robots
 * when it is a web page, and a failed read otherwise. A web page that another host sent (the sign-in page of a hotel network)
 * is a failed read, not the site refusing: it must not pause a site for hours.
 */
export function readAnswer(a: Answer, ownDenial = false, xml = false): { outcome: Outcome; body?: unknown } {
  let outcome = classify(a.status, a.type, a.challenge);
  // A board that answers in XML: the text is the content, and the parser says whether it is the list. A web page in its place is a check for robots.
  if (xml && a.status === 200 && !a.challenge) {
    const text = a.text ?? '';
    outcome = looksLikePage(text) ? 'blocked' : /xml|rss/i.test(a.type ?? '') || /^\s*<\?xml/.test(text) ? 'ok' : 'failed';
    if (outcome === 'blocked' && a.moved) outcome = 'failed';
    return outcome === 'ok' ? { outcome, body: text } : { outcome };
  }
  // A refusal the system words itself is about this one board (a company that closed its job site), where the system is known to do that.
  if (ownDenial && outcome === 'blocked' && !a.challenge && (a.status === 401 || a.status === 403) && /json/i.test(a.type ?? '')) outcome = 'gone';
  let body: unknown;
  if (outcome === 'ok') {
    try {
      body = JSON.parse(a.text ?? '');
    } catch {
      outcome = looksLikePage(a.text ?? '') ? 'blocked' : 'failed';
    }
  }
  if (outcome === 'blocked' && a.status === 200 && !a.challenge && a.moved) outcome = 'failed';
  return outcome === 'ok' ? { outcome, body } : { outcome };
}

/**
 * One sentence about a read that did not work, for the person. `why`: what kept the answer away or made it useless;
 * without it the status says it.
 */
export function failText(ats: BoardAts, o: 'gone' | 'failed', x: { status?: number; why?: 'timeout' | 'network' | 'moved' | 'unreadable' } = {}): string {
  const site = SITE[ats];
  if (o === 'gone') return `${site} says this board does not exist${x.status ? ` (${x.status})` : ''}.`;
  if (x.why === 'timeout') return `${site} did not answer within ${Math.round(FEED.timeoutMs / 1000)} seconds.`;
  if (x.why === 'moved') return `The network answered in place of ${site}. Check that this computer's internet connection is signed in.`;
  if (x.why === 'network' || !x.status) return `${site} could not be reached. Check the internet connection.`;
  if (x.why === 'unreadable' || x.status === 200) return `${site}'s answer could not be read.`;
  return `${site} answered with an error (${x.status}).`;
}

/** Why nothing is asked of a paused site, for the person: the reason the pause was given, else until when it lasts. */
export const pausedText = (ats: BoardAts, h: Pick<HostState, 'pausedUntil' | 'reason'>, now: number): string =>
  h.reason || `${SITE[ats]} is paused until ${clock(h.pausedUntil ?? now, now)}. Sobot tries again then.`;

/** What a notification says when a site starts a pause after refusing. */
export function pauseNotice(ats: BoardAts, h: Pick<HostState, 'pausedUntil' | 'reason'>, now: number): { title: string; message: string } {
  return {
    title: `Sobot paused ${SITE[ats]}`,
    message: `${pausedText(ats, h, now)} Sobot never tries to get around a refusal or a check for robots. There is nothing you need to do.`,
  };
}

/**
 * Is the next good read of this board a first read? Yes when it was never read, and when it was read but its postings were not kept:
 * a parked board keeps none, so what it lists the day it is small enough (or followed) was already open, not newly posted.
 */
export const isBaseline = (b: Pick<Board, 'readAt' | 'tier' | 'open' | 'ids' | 'gone1'>): boolean =>
  !b.readAt || b.tier === 'parked' || ((b.open ?? 0) > 0 && !b.ids.length && !b.gone1.length);

/** What the schedule needs to know besides the board. `listOn`: the public-list switch. `reposter`: the board reposts other employers' jobs. */
export interface Sched {
  now: number;
  maxOpen: number;
  reposter: boolean;
  listOn: boolean;
}

/**
 * A board with its group, the reason for it and its time to be read, after a read or a change by the person.
 * `due`: 'now' reads it in the next round (the person asked), 'next' a full interval from now, 'keep' leaves the time it has.
 * No time at all for a board that is off, for a reposter nobody follows (it is never read, read or not),
 * and for a board from the public list that nobody follows while the list is switched off, unless the person asked for this one.
 * A board with postings still waiting for their own read is first in line.
 */
export function settle(b: Board, f: Sched, due: 'now' | 'next' | 'keep', rand?: () => number): Board {
  const next: Board = { ...b };
  let { tier, why } = tierOf(b, f);
  // tierOf takes a never-read reposter for a new board.
  const idle = f.reposter && !b.pinned && tier !== 'off';
  if (idle) [tier, why] = ['parked', 'reposts'];
  next.tier = tier;
  if (why) next.why = why;
  else delete next.why;
  const listOff = b.origin === 'directory' && !b.pinned && !f.listOn && due !== 'now';
  if (tier === 'off' || idle || listOff) delete next.dueAt;
  else if (b.todo.length) next.dueAt = 1;
  else if (due === 'now') next.dueAt = f.now;
  else if (due === 'next' || b.dueAt === undefined) {
    const at = nextDue(next, f.now, rand);
    if (at === undefined) delete next.dueAt;
    else next.dueAt = at;
  }
  return next;
}

/** What the person is told when asked to read a Workable board again that Workable does not know. */
export const WORKABLE_GONE = "Workable blocks an address that asks for boards that do not exist. Open the company's job page, copy its address and follow it again.";

/**
 * A button on one board. retry: forget the failures and read it now. stop: leave it alone. start: read it again.
 * reset: forget what was seen, so the next read is a first read. A board the person stopped stays stopped until "start".
 * Workable throttles everybody after requests for boards that do not exist, so a Workable board that is gone is never asked for again: that throws.
 */
export function actOn(b: Board, action: 'retry' | 'stop' | 'start' | 'reset', f: Sched, rand?: () => number): Board {
  if (action === 'stop') {
    const next: Board = { ...b, tier: 'off', why: 'stopped' };
    delete next.dueAt;
    return next;
  }
  const gone = b.why === 'gone';
  if (gone && b.ats === 'workable') throw new Error(WORKABLE_GONE);
  const next: Board = { ...b };
  if (action === 'reset') {
    Object.assign(next, { ids: [], gone1: [], todo: [] });
    for (const k of ['readAt', 'etag', 'todoBase', 'open', 'fit'] as const) delete next[k];
  }
  // A board that was gone gets its two chances again.
  if (action !== 'start' || gone) {
    next.fails = 0;
    delete next.goneAt;
    delete next.error;
  }
  if (gone || action === 'start') delete next.why;
  return settle(next, f, 'now', rand);
}

/**
 * The board of a company somebody follows: a new row, or the row there is, marked as followed.
 * Following clears "stopped" (the person asked for it again) and makes the board due now, but a board the site said is gone stays off
 * until "Try again", and a board that is already followed keeps its time. Nor is a board read sooner than its site allows.
 */
export function pinRow(b: Board | undefined, w: { ats: BoardAts; token: string; eu?: boolean; name?: string; domain?: string }, now: number): Board {
  const id = `${w.ats}:${w.token.toLowerCase()}`;
  if (!b) {
    const row: Board = { id, ats: w.ats, token: w.token, name: w.name || w.token, origin: 'pin', pinned: true, tier: 'hot', dueAt: now, ids: [], gone1: [], todo: [], fails: 0 };
    if (w.eu) row.eu = true;
    if (w.domain) row.domain = w.domain;
    return row;
  }
  const next: Board = { ...b, pinned: true };
  if (!next.domain && w.domain) next.domain = w.domain;
  if (next.name === next.token && w.name && w.name !== w.token) next.name = w.name;
  if (b.why === 'gone') return next;
  const was = b.pinned && b.tier === 'hot';
  delete next.why;
  next.tier = 'hot';
  if (!was || b.dueAt === undefined) {
    const soonest = b.okAt === undefined ? now : Math.max(now, b.okAt + FEED.minEvery[b.ats]);
    next.dueAt = b.dueAt !== undefined && b.dueAt <= soonest ? b.dueAt : soonest;
  }
  return next;
}

/**
 * A board nobody follows any more. One that only existed because it was followed is switched off; any other goes back to the group
 * its own postings put it in, and keeps its time. Jobs already saved stay.
 */
export function unpinRow(b: Board, f: Sched, rand?: () => number): Board {
  const next: Board = { ...b };
  delete next.pinned;
  if (b.origin !== 'pin') return settle(next, f, 'keep', rand);
  next.tier = 'off';
  if (b.why !== 'gone') next.why = 'stopped';
  delete next.dueAt;
  return next;
}

const filled = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * A board seen in a job link: a new row (never read, due now), or the row there is with the name, site address and company facts it lacked.
 * Undefined when nothing changes. A board the person stopped is never changed.
 */
export function learnRow(b: Board | undefined, ref: { ats: BoardAts; token: string; eu?: boolean }, hint: { name?: string; domain?: string; info?: Board['info'] }, now: number): Board | undefined {
  const name = hint.name?.trim();
  const info = Object.fromEntries(Object.entries(hint.info ?? {}).filter(([, v]) => filled(v))) as NonNullable<Board['info']>;
  if (!b) {
    const row: Board = { id: `${ref.ats}:${ref.token.toLowerCase()}`, ats: ref.ats, token: ref.token, name: name || ref.token, origin: 'learned', tier: 'new', dueAt: now, ids: [], gone1: [], todo: [], fails: 0 };
    if (ref.eu) row.eu = true;
    if (hint.domain) row.domain = hint.domain;
    if (Object.keys(info).length) row.info = info;
    return row;
  }
  if (b.why === 'stopped') return undefined;
  const next: Board = { ...b };
  let changed = false;
  if (b.name === b.token && name && name !== b.name) {
    next.name = name;
    changed = true;
  }
  if (!b.domain && hint.domain) {
    next.domain = hint.domain;
    changed = true;
  }
  const known = Object.fromEntries(Object.entries(b.info ?? {}).filter(([, v]) => filled(v)));
  const added = Object.keys(info).filter((k) => !(k in known));
  if (added.length) {
    next.info = { ...info, ...known };
    changed = true;
  }
  return changed ? next : undefined;
}

/** Somebody a board's postings may be for: a profile with its rules. `followed`: this profile follows the board. */
export interface Viewer {
  profileId: string;
  followed: boolean;
  rules: Rules & Pick<Settings, 'feedMaxAgeDays'>;
}

export interface Sifted {
  /** The profiles the posting is saved for. */
  keep: Viewer[];
  /** Nobody keeps it: the reason of the profile that came closest. */
  left?: 'role' | 'old' | 'place' | 'abroad';
  /** Near misses: the title fits a profile and the place does not. */
  skips: FeedSkip[];
}

const CLOSER = { role: 1, old: 2, place: 3, abroad: 3 };

/**
 * Who a newly seen posting is for. Per profile: the title first; on a board's first read then its age (`keepAtBaseline`), so that
 * years of old postings are neither saved nor shown as near misses; then the place.
 * `deep` false is the first look at a posting whose text is not known yet (a Greenhouse list): title and what the place itself says.
 */
export function sift(p: Posting, company: string, viewers: Viewer[], baseline: boolean, now: number, deep = true): Sifted {
  const out: Sifted = { keep: [], skips: [] };
  let far = 0;
  for (const v of viewers) {
    let why: Sifted['left'];
    let miss: Misfit | undefined;
    if (titleMisfit(p.title, v.rules)) why = 'role';
    else if (baseline && !keepAtBaseline(p, v.followed, v.rules.feedMaxAgeDays, now)) why = 'old';
    else {
      miss = deep
        ? misfit(p, v.rules)
        : mayFit(p, v.rules)
          ? undefined
          : abroadPlace(p.location, v.rules.country)
            ? { tag: 'Other country', why: 'remote, but only for people in another country' }
            : { tag: 'Not remote', why: 'its place says the job is on site or hybrid' };
      if (miss) why = miss.tag === 'Other country' ? 'abroad' : miss.tag === 'Other role' ? 'role' : 'place';
    }
    if (!why) {
      out.keep.push(v);
      continue;
    }
    if (miss && why !== 'role') out.skips.push({ at: now, profileId: v.profileId, company, title: p.title, location: p.location, tag: miss.tag, why: miss.why, url: p.url });
    if (CLOSER[why] > far) {
      far = CLOSER[why];
      out.left = why;
    }
  }
  if (out.keep.length) delete out.left;
  return out;
}

/** Which postings get their own read (a site whose list has no text): the newest first, one without a date last, at most `max`. */
export function pickTodo(passed: Pick<Posting, 'id' | 'postedAt'>[], max: number = FEED.todoMax): { ids: string[]; dropped: number } {
  const sorted = [...passed].sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).map((p) => p.id);
  const ids = [...new Set(sorted)];
  return { ids: ids.slice(0, Math.max(0, max)), dropped: Math.max(0, ids.length - Math.max(0, max)) };
}

/**
 * Every key a board's posting is saved under: board and id first (the id a new row gets), then the id alone, then the other names its
 * apply link gives. Never the address of a page, even when the form is on the company's own site: several postings can share one page.
 */
export function postingKeys(b: Pick<Board, 'ats' | 'token'>, p: Pick<Posting, 'id' | 'applyUrl'>): string[] {
  const own = [`${b.ats}:${b.token.toLowerCase()}:${p.id}`, `${b.ats}:?:${p.id}`];
  const linked = p.applyUrl ? jobKeys(p.applyUrl).filter((k) => !k.startsWith('url:')) : [];
  return [...new Set([...own, ...linked])];
}

type Unsent = Pick<Job, 'source' | 'status' | 'closedAt' | 'autoClosed'>;
const waiting = (j: Pick<Job, 'status'>) => j.status === 'new' || j.status === 'queued';
const fromBoard = (j: Pick<Job, 'source'>) => j.source === 'watchlist' || j.source === 'board';

/**
 * What a posting that was taken down does to its job; nothing when the job says so already.
 * Every job gets the date. Only one nobody acted on yet moves to skipped; an application that was sent stays what it is.
 */
export function closePatch(j: Pick<Job, 'status' | 'closedAt'>, now: number): Partial<Job> | undefined {
  if (j.closedAt) return undefined;
  return { closedAt: now, ...(waiting(j) ? { status: 'skipped' as const, autoClosed: true } : {}) };
}

/** What being listed again does to a job marked as taken down. It comes back to new only when the feed itself had moved it to skipped. */
export function reopenPatch(j: Pick<Job, 'status' | 'closedAt' | 'autoClosed'>): Partial<Job> | undefined {
  if (!j.closedAt) return undefined;
  return { closedAt: undefined, autoClosed: false, ...(j.autoClosed && j.status === 'skipped' ? { status: 'new' as const } : {}) };
}

/** A board the site no longer knows takes its unsent jobs with it. Only jobs the board itself brought: a job site's link may still work. */
export function shelvePatch(j: Pick<Job, 'source' | 'status'>): Partial<Job> | undefined {
  return fromBoard(j) && waiting(j) ? { status: 'skipped', autoClosed: true } : undefined;
}

/**
 * The board answers again. A job it took along comes back when its posting is still listed (`listed`), and is marked as taken down when it is not.
 * Such a job is skipped by the feed without a closing date; nothing else looks like that.
 */
export function unshelvePatch(j: Unsent, listed: boolean, now: number): Partial<Job> | undefined {
  if (!fromBoard(j) || !j.autoClosed || j.status !== 'skipped' || j.closedAt) return undefined;
  return listed ? { status: 'new', autoClosed: false } : { closedAt: now };
}

/** One line about a finished day ("Job boards on Dec 8: 14 new postings, 3 kept, 2 closed."). Nothing for a day on which nothing happened. */
export function daySummary(run: Pick<FeedRun, 'day' | 'fresh' | 'kept' | 'closed'>): string | undefined {
  if (!(run.fresh || run.kept || run.closed)) return undefined;
  const [y, m, d] = run.day.split('-').map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `Job boards on ${day}: ${run.fresh} new posting${run.fresh === 1 ? '' : 's'}, ${run.kept} kept, ${run.closed} closed.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Between the feed and the apply queue
// ---------------------------------------------------------------------------------------------------------------------

/** The board site a link is on (its host), or nothing for any other site. Where a form opens decides which site's pause applies to it. */
export function siteOf(url: string | undefined): BoardAts | undefined {
  let h: string;
  try {
    h = new URL(url ?? '').hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return boardSiteOf(h);
}

const BOARD_KEY = new RegExp(`^(${BOARD_ALT}):(.+):([^:]+)$`);

/**
 * The board and posting id a job's own keys name ("greenhouse:acme:77" gives board "greenhouse:acme", posting "77"), or nothing when no key
 * names a board of the four sites. Its id first, then its other keys. "?" (no board) and Workable's old short-link key ("workable:j:") name none.
 */
export function postingOfJob(j: Pick<Job, 'id' | 'keys'>): { board: string; posting: string } | undefined {
  for (const key of [j.id, ...(j.keys ?? [])]) {
    const m = key.replace(/^[^:~]*~/, '').match(BOARD_KEY);
    if (!m || m[2] === '?' || (m[1] === 'workable' && m[2] === 'j')) continue;
    return { board: `${m[1]}:${m[2].toLowerCase()}`, posting: m[3] };
  }
  return undefined;
}

/** How old a board's last good read may be for its list to say whether a posting is still open. */
export const LISTED_FRESH_MS = 30 * MIN;

/**
 * Does the board still list the posting? From a good read in the last 30 minutes: 'listed'; 'unlisted' when it is missing from that read but was
 * listed before (the feed closes it at the next read, or it comes back), or when the board was read only once; 'absent' when the board has not
 * listed it in any of two or more reads, so the feed will never close it (a job site's stale copy of a posting taken down before Sobot read the board).
 * 'stale' when that read is older (read the board once, then ask again); 'unknown' when the board cannot say: no such board, never read successfully,
 * off, parked or otherwise keeping no ids, or not read by Sobot at all now. Not knowing is never a reason to hold a job back.
 */
export type Listing = 'listed' | 'unlisted' | 'absent' | 'stale' | 'unknown';
export function listing(b: Board | undefined, posting: string, now: number): Listing {
  if (!b || b.okAt === undefined || b.tier === 'off' || isBaseline(b)) return 'unknown';
  if (now - b.okAt > LISTED_FRESH_MS) return b.dueAt === undefined ? 'unknown' : 'stale';
  const p = posting.toLowerCase();
  const has = (list: string[]) => list.some((id) => id.toLowerCase() === p);
  if (has(b.ids)) return 'listed';
  return has(b.gone1) || b.readAt === undefined || b.readAt >= b.okAt ? 'unlisted' : 'absent';
}

/**
 * What the queue does with a queued job before it opens its form. In this order:
 * a posting the company took down goes to skipped; a job whose twin (same opening, another posting) is being applied to or further goes back to new;
 * a job on a site that is paused after refusing Sobot waits; a stale list is read once (`read`), and after that read (`readDone`) a list that still
 * cannot say lets the form open; a fresh list without the posting makes the job wait (the feed closes it after its second read, or it comes back),
 * or, when the board has not listed it in two reads or more, closes it (`close`: stamp it taken down).
 */
export type Gate =
  | { do: 'open' }
  | { do: 'skip'; note: string; close?: boolean }
  | { do: 'back'; note: string }
  /** Left for the person: no form is opened for it by Sobot. */
  | { do: 'review'; note: string }
  | { do: 'wait'; why: 'paused' | 'unlisted' }
  | { do: 'read' };
export function gateJob(
  j: Pick<Job, 'company' | 'closedAt'> & Partial<Pick<Job, 'queuedBy'>>,
  x: { twin?: Pick<Job, 'id'>; paused: boolean; listing: Listing; readDone: boolean; sent?: string; firm?: string },
): Gate {
  if (j.closedAt) return { do: 'skip', note: 'The company took this posting down' };
  // The ledger says Submit was pressed for this opening before (the job was deleted and found again, or set back to queued): never a second form.
  if (x.sent) return { do: 'review', note: `${x.sent}. Sobot does not apply twice. Check the company's site or your email; if it did not go through, apply on the page yourself.` };
  if (x.twin) return { do: 'back', note: `Not applied: ${j.company} already has your application for this job under another posting.` };
  // A job the person queued is theirs to send; one autopilot queued waits its turn.
  if (x.firm && j.queuedBy === 'auto') return { do: 'back', note: `Not applied: ${x.firm}.` };
  if (x.paused) return { do: 'wait', why: 'paused' };
  if (x.listing === 'unlisted') return { do: 'wait', why: 'unlisted' };
  // Read and not listed, again and again: nothing would ever close it, and a waiting job would hold its place in the day's limit for good.
  // Marked as taken down, so the feed reopens it if the board ever lists it.
  if (x.listing === 'absent') return { do: 'skip', note: "The company's job board does not list this posting any more", close: true };
  if (x.listing === 'stale' && !x.readDone) return { do: 'read' };
  return { do: 'open' };
}

/**
 * Why the queue stops when every job left waits: sites that are paused (with the time each pause ends) and postings no longer listed.
 * Nothing when nothing waits. `autopilot`: whether it starts the queue again by itself.
 */
export function waitNote(paused: { ats: BoardAts; until: number }[], unlisted: number, autopilot: boolean, now: number): string | undefined {
  if (!paused.length && !unlisted) return undefined;
  const parts: string[] = [];
  if (paused.length) {
    const sites = [...new Map(paused.map((p) => [p.ats, p])).values()];
    const one = (p: { ats: BoardAts; until: number }) => `${SITE[p.ats]} refused Sobot's requests and is paused until ${clock(p.until, now)}`;
    parts.push(sites.map(one).join('; '));
  }
  if (unlisted) parts.push(unlisted === 1 ? 'the company no longer lists the job that is queued' : `the companies no longer list the ${unlisted} jobs that are queued`);
  const again = autopilot ? 'Autopilot starts applying again at its next check.' : 'Press Start applying later to try again.';
  return `Applying waits: ${parts.join('; ')}. Nothing was used up. ${again}`;
}

/** Does this lane hold back this round? Yes while the apply queue has a form open on this lane's site: reads right before a submit there can bring a robot check onto the form. */
export const formOnSite = (ats: BoardAts, formLink: string | undefined): boolean => siteOf(formLink) === ats;

// ---------------------------------------------------------------------------------------------------------------------
// Every posting read, kept
// ---------------------------------------------------------------------------------------------------------------------

/** A board that nobody follows and that lists more than this is not kept posting by posting: it is a job site or a very large employer. */
export const SEEN_MAX = 2000;

export const seenId = (board: string, posting: string) => `${board}:${posting}`;

/** The light record of a posting as its board listed it. `base`: the read was the board's first, so the posting was already open. */
export function seenRow(b: Pick<Board, 'id' | 'name'>, p: Posting, now: number, base: boolean): Seen {
  const row: Seen = { id: seenId(b.id, p.id), board: b.id, company: b.name, title: p.title, url: p.url, seenAt: now, at: p.postedAt !== undefined ? Math.min(p.postedAt, now) : base ? 0 : now };
  if (p.applyUrl) row.applyUrl = p.applyUrl;
  if (p.location) row.location = p.location;
  if (p.remote !== undefined) row.remote = p.remote;
  if (p.salary) row.salary = p.salary;
  if (p.postedAt !== undefined) row.postedAt = p.postedAt;
  if (p.postedKind) row.postedKind = p.postedKind;
  if (base) row.base = true;
  return row;
}

/**
 * The rows to write after a board was read. `have`: the board's stored rows. `listed`: a row for every posting the board lists now.
 * `closed`: ids of rows whose posting was missing twice. `closeMissing`: the board keeps no list of its own (a large board), so a stored
 * posting that is not listed any more is closed at once.
 * A posting already stored keeps its row, and with it the time it was first seen: the same read done twice (the worker stopped in between) changes nothing.
 * A posting that is listed again is open again. The reader says which postings were already open before (`base` on the row).
 */
export function seenPlan(have: Seen[], listed: Seen[], closed: string[], closeMissing: boolean, now: number): Seen[] {
  const old = new Map(have.map((r) => [r.id, r]));
  const out: Seen[] = [];
  const now_ = new Set<string>();
  for (const row of listed) {
    if (now_.has(row.id)) continue;
    now_.add(row.id);
    const cur = old.get(row.id);
    if (!cur) {
      // A large board keeps no list of its own, so its reader cannot tell a new posting from an old one: once the board has rows, an unknown posting is new.
      if (row.base && closeMissing && have.length) {
        const { base: _base, ...fresh } = row;
        out.push({ ...fresh, at: fresh.postedAt !== undefined ? fresh.at : now });
      } else out.push(row);
    } else if (cur.closedAt !== undefined) {
      const { closedAt: _closedAt, ...open } = cur;
      out.push(open);
    }
  }
  const close = (r: Seen | undefined) => {
    if (r && r.closedAt === undefined && !now_.has(r.id)) out.push({ ...r, closedAt: now });
  };
  if (closeMissing) have.forEach(close);
  else for (const id of closed) close(old.get(id));
  return out;
}

/** Could this stored posting fit somebody? The light check on title and place: the text of a posting is not stored. */
export const seenFits = (r: Pick<Seen, 'title' | 'location' | 'remote'>, rules: Rules[]): boolean => rules.some((x) => mayFit(r, x));

/**
 * The filters of every profile in one short key. A board remembers the key its postings were last checked against (`Board.sifted`);
 * when the key is another one, the board's next read checks every listed posting again, not only the new ones.
 */
export function rulesKey(people: { profileId: string; rules: Rules & Pick<Settings, 'feedMaxAgeDays'> }[], maxOpen: number): string {
  const text = JSON.stringify([
    maxOpen,
    ...[...people]
      .sort((a, b) => a.profileId.localeCompare(b.profileId))
      .map((p) => [p.profileId, p.rules.target, p.rules.titleInclude, p.rules.titleExclude, p.rules.country, p.rules.feedMaxAgeDays]),
  ]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Does this read have to check every listed posting again? Only a board that was checked before, under other filters. A first read checks everything anyway. */
export const mustResift = (b: Pick<Board, 'sifted'>, key: string, baseline: boolean): boolean => !baseline && b.sifted !== undefined && b.sifted !== key;
