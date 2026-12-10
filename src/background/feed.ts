import { applyUrlFor, formUrl } from '../shared/ats';
import { BOARDS } from '../shared/kinds';
import { BOARD_SITES, boardFromUrl, boardId, boardNameOk, detailUrl, firstPageOnly, listBody, listHasText, listUrl, pageSize, parseDetail, parseList, withRemote } from '../shared/boards';
import {
  appliedFor,
  boardsById,
  changeBoard,
  countNudges,
  countPostings,
  db,
  deletePostings,
  dueBoards,
  findJob,
  getBoard,
  getJob,
  jobsOf,
  jobsOfBoard,
  logEvent,
  nudgedBoards,
  patchJob,
  postingsAfter,
  prunePostings,
  pruneSightings,
  scheduledBoards,
  searchBoards,
  syncPostings,
  tierCounts,
} from '../shared/db';
import { isReposter, type DirectoryState } from '../shared/directory';
import { NUDGE, takeNudge } from '../shared/sightings';
import {
  FEED,
  SEEN_MAX,
  actOn,
  addSkip,
  afterFailure,
  closePatch,
  dayOf,
  daySummary,
  diffBoard,
  diffPartial,
  failText,
  formOnSite,
  gapFor,
  hostAfter,
  hostWait,
  isBacklog,
  isBaseline,
  lagStats,
  mustResift,
  learnRow,
  pauseNotice,
  pausedText,
  pickTodo,
  pinRow,
  planLane,
  postingKeys,
  problemShown,
  readAnswer,
  totalAfter,
  reopenPatch,
  retryAfterMs,
  rulesKey,
  runOf,
  seenFits,
  seenId,
  seenPlan,
  seenRow,
  settle,
  shelvePatch,
  sift,
  slotsFor,
  tierOf,
  unpinRow,
  unshelvePatch,
  type Answer,
  type Sched,
  type Viewer,
} from '../shared/feed';
import { SITE, type BoardRow } from '../shared/feedText';
import { aiReady, getActiveProfileId, getProfile, getSettings, hasResume, listProfiles, scopedId } from '../shared/settings';
import { ledgerOf } from '../shared/ledger';
import { autoApply, jobVerdict, scoreOrder } from '../shared/startup';
import { mayFit, titleMisfit } from '../shared/target';
import type { Board, BoardAts, CompanyInfo, FeedRun, FeedSkip, FeedStatus, HostState, Job, Posting, Seen, Settings, SourceStat, Tier, WatchCompany } from '../shared/types';
import { queueAndApply } from './autopilot';
import { refreshDirectory, setDirectory } from './directory';
import { scoreAndStore, upsertJob } from './discovery';
import { notify } from './notify';
import { getQueue } from './queue';

/**
 * The job feed: every minute, read the company job boards that are due, save the new postings that fit somebody, and mark the ones taken down.
 * This file only asks, saves and keeps time. What an answer means, which board is read when and who a posting is for is decided in shared/feed.ts.
 * Nothing is remembered in this file: boards and jobs are in IndexedDB, each site's state and the day's counters in chrome.storage.local,
 * so a worker that Chrome stops in the middle picks up where it was.
 */
export const FEED_ALARM = 'feed';

/** Held by a round, and by a single read a button asked for: the two never run at the same time. */
const ROUND = 'sobot-feed';
const RUN = 'feed:run';
const SKIPS = 'feed:skips';
/** Ids of the boards somebody follows. */
const PINS = 'feed:pins';
/** Ids of the boards whose last read failed, newest first. */
const PROBLEMS = 'feed:problems';
const DIR = 'feed:dir';
/** The public-list switch as it was last applied to the boards. */
const DIR_ON = 'feed:dirOn';
/** The day a failed download of the public list was last put in the log. */
const DIR_WARNED = 'feed:dirWarned';
/** The day postings taken down long ago were last cleared out. */
const PRUNED = 'feed:pruned';
/** Counters per job site (written in sightings.ts). */
const SOURCES = 'feed:sources';
/** The pass over the stored postings after a change of filters: see `sweep`. */
const SWEEP = 'feed:sweep';
const SWEEP_BATCH = 10_000;
const PRUNE_BATCH = 5000;
export const hostKey = (ats: BoardAts) => `feed:${ats}`;

/** What a page gets at most. */
const MAX_ROWS = 100;
const PROBLEMS_KEPT = 300;
/** How long a read that a button asked for may take. Postings that are still waiting for their own read then are read by the next rounds. */
const NOW_WINDOW = 30_000;

const local = () => chrome.storage.local;
const stored = async <T>(key: string) => (await local().get(key))[key] as T | undefined;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Change one stored value: `fn` gets what is there and returns what to store, or undefined to leave it.
 * One writer at a time per key: chrome.storage has no transactions, and the four sites are read side by side.
 */
function edit<T>(key: string, fn: (old: T | undefined) => T | undefined): Promise<T | undefined> {
  return navigator.locks.request(`sobot-${key}`, async (): Promise<T | undefined> => {
    const old = await stored<T>(key);
    const next = fn(old);
    if (next !== undefined) await local().set({ [key]: next });
    return next ?? old;
  });
}

/** Chrome stops a worker that looks idle for 30 seconds, and a request that is on its way does not count as work. A call to Chrome does. */
function awake(): () => void {
  const t = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => {}), 20_000);
  return () => clearInterval(t);
}

/** The one-minute timer follows the "read company boards" setting. */
export async function ensureFeed(): Promise<void> {
  if (!(await getSettings()).feedOn) {
    await chrome.alarms.clear(FEED_ALARM);
    return;
  }
  if ((await chrome.alarms.get(FEED_ALARM))?.periodInMinutes !== 1) await chrome.alarms.create(FEED_ALARM, { periodInMinutes: 1, delayInMinutes: 1 });
}

// ---------------------------------------------------------------------------------------------------------------------
// One request
// ---------------------------------------------------------------------------------------------------------------------

/** `status`: what the site answered with. Missing when nothing came back (time-out, no network) and when nothing was asked (paused). */
export type Asked = { outcome: 'ok'; body: unknown; etag?: string } | { outcome: 'same' } | { outcome: 'gone' | 'throttled' | 'blocked' | 'failed' | 'paused'; error: string; status?: number };

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * The only door to a board site. One request at a time per site, never sooner after the last one than the pace allows,
 * and none at all while the site's pause runs. A site that refuses is left alone: Sobot never tries to get around a refusal or a check for robots.
 * `detail`: the request is for one posting, not for a list (it is counted apart).
 */
export function ask(ats: BoardAts, url: string, etag?: string, detail?: boolean, post?: unknown): Promise<Asked> {
  return navigator.locks.request(`sobot-host-${ats}`, async (): Promise<Asked> => {
    const key = hostKey(ats);
    const gap = gapFor(ats, (await getSettings()).feedPace);
    const was = await stored<HostState>(key);
    const wait = hostWait(was, Date.now());
    if (wait === 'paused') return { outcome: 'paused', error: pausedText(ats, was ?? {}, Date.now()) };
    if (wait > 0) await sleep(Math.min(wait, gap));

    const begun = Date.now();
    // Written before the request: a worker that Chrome stops in the middle must not find the site free at once when it starts again.
    const before: HostState = { ...(was ?? { strikes: 0, day: dayOf(begun), ok: 0, same: 0, failed: 0, details: 0, cleanSince: begun }), nextAt: begun + gap };
    await local().set({ [key]: before });

    let got: Answer = { status: 0 };
    let why: 'timeout' | 'network' | 'moved' | 'unreadable' | undefined;
    let retryAfter: string | null = null;
    let tag: string | undefined;
    try {
      // `post`: the question goes in the body, as the site's own job page sends it.
      const how = post === undefined ? { headers: etag ? { 'If-None-Match': etag } : ({} as Record<string, string>) } : { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(post) };
      const res = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', ...how, signal: AbortSignal.timeout(FEED.timeoutMs) });
      const text = res.status === 200 ? await res.text() : undefined;
      // An answer that is not read is let go, so its connection does not stay open.
      if (text === undefined) void res.body?.cancel().catch(() => {});
      got = {
        status: res.status,
        type: res.headers.get('content-type'),
        challenge: res.headers.get('cf-mitigated')?.toLowerCase() === 'challenge',
        text,
        moved: !!res.url && hostOf(res.url) !== hostOf(url),
      };
      retryAfter = res.headers.get('retry-after');
      tag = res.headers.get('etag') ?? undefined;
    } catch (e) {
      why = (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network';
    }

    const { outcome, body } = readAnswer(got, !!BOARDS[ats].ownDenial, !!BOARDS[ats].xml);
    const now = Date.now();
    const next = hostAfter(before, ats, outcome, now, {
      // The gap is counted from the start of one request to the start of the next, but after a slow answer the site still gets a second of rest.
      gapMs: Math.max(gap - (now - begun), Math.min(gap, 1000)),
      jitterMs: Math.floor(Math.random() * 300),
      status: got.status || undefined,
      retryAfterMs: retryAfterMs(retryAfter, now),
      detail,
    });
    await local().set({ [key]: next });

    if (outcome === 'ok') return { outcome, body, etag: tag };
    if (outcome === 'same') return { outcome };
    if (outcome === 'throttled' || outcome === 'blocked') {
      const error = pausedText(ats, next, now);
      // Once per pause: nothing is asked while it runs, so the refusal that starts it is the only one there is.
      await logEvent('warn', error);
      if (outcome === 'blocked') {
        const told = pauseNotice(ats, next, now);
        notify(told.title, told.message);
      }
      return { outcome, error, status: got.status };
    }
    if (outcome === 'failed' && !why && got.status === 200) why = got.moved ? 'moved' : 'unreadable';
    return { outcome, error: failText(ats, outcome, { status: got.status || undefined, why }), ...(got.status ? { status: got.status } : {}) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// What a round knows
// ---------------------------------------------------------------------------------------------------------------------

interface Ctx {
  /** No request starts after this. */
  until: number;
  /** The feed's own settings are the same for every profile. */
  settings: Settings;
  /** Every profile with its rules. */
  people: { profileId: string; settings: Settings }[];
  /** Board id -> the profiles that follow it. */
  follows: Map<string, string[]>;
  /** A board that lists more postings than this is not a startup for anybody. */
  maxOpen: number;
  /** Every profile's filters in one key: a board whose postings were checked under another key is checked again. */
  rulesKey: string;
}

/** Requests one site may still start, and until when. */
interface Budget {
  left: number;
  until: number;
}

type Count = 'fresh' | 'kept' | 'role' | 'place' | 'abroad' | 'large' | 'old' | 'closed' | 'scored';
type Counts = Partial<Record<Count, number>>;
const add = (c: Counts, k: Count, n = 1) => {
  c[k] = (c[k] ?? 0) + n;
};

async function loadFollows(): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const w of await (await db()).getAll('watch')) {
    const id = boardId(w.ats, w.token);
    out.set(id, [...(out.get(id) ?? []), w.profileId]);
  }
  return out;
}

async function loadCtx(windowMs: number): Promise<Ctx> {
  const profiles = await listProfiles();
  const people = await Promise.all(profiles.map(async (p) => ({ profileId: p.id, settings: await getSettings(p.id) })));
  const maxOpen = Math.max(...people.map((p) => p.settings.startupMaxSize));
  return { until: Date.now() + windowMs, settings: await getSettings(), people, follows: await loadFollows(), maxOpen, rulesKey: rulesKey(people.map((p) => ({ profileId: p.profileId, rules: p.settings })), maxOpen) };
}

const sched = (b: Pick<Board, 'ats' | 'token'>, ctx: Ctx, listOn = ctx.settings.feedDirectory): Sched => ({ now: Date.now(), maxOpen: ctx.maxOpen, reposter: isReposter(b.ats, b.token), listOn });

/** The public-list switch as it is at this moment, asked only for a board it matters to: the person may turn it off while a round runs. */
const listNow = async (b: Board, ctx: Ctx) => (b.origin === 'directory' && !b.pinned ? (await getSettings()).feedDirectory : ctx.settings.feedDirectory);

/** Who a board's postings may be for: the profiles that follow it and, unless the board only exists because somebody follows it, every other profile. */
function viewersOf(b: Board, ctx: Ctx): Viewer[] {
  const fans = ctx.follows.get(b.id) ?? [];
  return ctx.people.filter((p) => fans.includes(p.profileId) || b.origin !== 'pin').map((p) => ({ profileId: p.profileId, followed: fans.includes(p.profileId), rules: p.settings }));
}

/** Add to the day's counters. A day that has ended gets its one line in the log first. `done`: a round finished. */
async function bump(delta: Counts, done?: { at: number; tookMs: number }): Promise<FeedRun> {
  const now = Date.now();
  if (!done && !Object.values(delta).some(Boolean)) return runOf(await stored<FeedRun>(RUN), now);
  let ended: FeedRun | undefined;
  const run = await edit<FeedRun>(RUN, (old) => {
    if (old && old.day !== dayOf(now)) ended = old;
    const next = runOf(old, now);
    for (const [k, n] of Object.entries(delta) as [Count, number][]) next[k] += n;
    return { ...next, ...done };
  });
  const line = ended && daySummary(ended);
  if (line) await logEvent('info', line);
  return run ?? runOf(undefined, now);
}

const forgetProblem = (id: string) => edit<string[]>(PROBLEMS, (ids) => (ids?.includes(id) ? ids.filter((x) => x !== id) : undefined));
const noteProblem = (id: string) => edit<string[]>(PROBLEMS, (ids) => (ids?.[0] === id ? undefined : [id, ...(ids ?? []).filter((x) => x !== id)].slice(0, PROBLEMS_KEPT)));

/** Copy the result of a read to the rows of the people who follow the board, with the company's name once it is known. A row that was removed in the meantime stays removed. */
async function noteWatch(b: Board, ctx: Ctx, patch: Pick<WatchCompany, 'lastCheckedAt' | 'lastError'>) {
  const fans = ctx.follows.get(b.id);
  if (!fans?.length) return;
  const tx = (await db()).transaction('watch', 'readwrite');
  for (const pid of fans) {
    const w = await tx.store.get(scopedId(pid, b.id));
    if (!w) continue;
    const next: WatchCompany = { ...w, ...patch };
    if (w.name === w.token && b.name !== b.token) next.name = b.name;
    await tx.store.put(next);
  }
  await tx.done;
}

// ---------------------------------------------------------------------------------------------------------------------
// Saving what a board lists
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Save newly seen postings as jobs, for every profile they fit. `baseline`: they come from the board's first read, so they were already open.
 * Returns the time to move the board's `matchAt` to, when a posting fits somebody. `quiet`: postings looked at once more after a change of filters;
 * the ones left out were counted and listed when they were new.
 */
async function saveFresh(b: Board, postings: Posting[], baseline: boolean, ctx: Ctx, counts: Counts, quiet = false): Promise<number | undefined> {
  const viewers = viewersOf(b, ctx);
  const now = Date.now();
  // The number of open jobs is only said when it is known and above 0: autopilot reads it as the size of the company.
  const info: CompanyInfo = { ...b.info, ...((b.open ?? 0) > 0 ? { openJobs: b.open } : {}) };
  const skips: FeedSkip[] = [];
  let matchAt: number | undefined;
  for (const p of postings) {
    const who = sift(p, b.name, viewers, baseline, now);
    if (!quiet) skips.push(...who.skips);
    if (who.left && !quiet) add(counts, who.left);
    let made = false;
    for (const v of who.keep) {
      const { job, created } = await upsertJob(
        {
          profileId: v.profileId,
          source: v.followed ? 'watchlist' : 'board',
          ats: b.ats,
          title: p.title,
          company: b.name,
          companyDomain: b.domain,
          companyInfo: Object.keys(info).length ? info : undefined,
          location: p.location,
          remote: p.remote,
          url: p.url,
          applyUrl: p.applyUrl || applyUrlFor(b.ats, b.token, p.id),
          description: p.description,
          salary: p.salary,
          postedAt: p.postedAt,
          postedKind: p.postedKind,
          ...(isBacklog(p, baseline, now) ? { backlog: true } : {}),
        },
        postingKeys(b, p),
      );
      made ||= created;
      // A posting that was taken down and is listed again.
      if (!created && job.closedAt) await patchJob(job.id, reopenPatch, 'The posting is listed again');
    }
    if (made && !baseline) add(counts, 'kept');
    const at = !who.keep.length ? undefined : !baseline ? now : p.postedAt === undefined ? undefined : Math.min(p.postedAt, now);
    if (at !== undefined && at > (matchAt ?? 0)) matchAt = at;
  }
  if (skips.length) await edit<FeedSkip[]>(SKIPS, (ring) => skips.reduce(addSkip, ring ?? []));
  return matchAt;
}

/**
 * Keep the light record of what a board lists: a row for every listed posting it does not have yet, and the date on the ones taken down.
 * Done before jobs are saved and before the board row is written, so a worker stopped in between repeats the read and loses nothing.
 */
async function keepSeen(board: string, listed: Seen[], closed: string[], closeMissing: boolean, now: number): Promise<void> {
  if (!listed.length && !closed.length && !closeMissing) return;
  const ids = closed.map((id) => seenId(board, id));
  await syncPostings(board, (have) => seenPlan(have, listed, ids, closeMissing, now));
}

/** Does some profile this posting is for have no job row for it yet? */
async function lacksJob(b: Board, p: Posting, viewers: Viewer[]): Promise<boolean> {
  for (const v of viewers) if (!(await findJob(postingKeys(b, p).map((k) => scopedId(v.profileId, k))))) return true;
  return false;
}

/** Postings missing from two good reads in a row: their jobs get the date, and the ones nobody acted on move to skipped. */
async function closePostings(b: Board, ids: string[], ctx: Ctx, counts: Counts) {
  const now = Date.now();
  for (const id of ids) {
    let any = false;
    for (const p of ctx.people) {
      const job = await findJob([`${b.id}:${id}`, `${b.ats}:?:${id}`].map((k) => scopedId(p.profileId, k)));
      if (!job || job.closedAt) continue;
      await patchJob(job.id, (cur) => closePatch(cur, now), 'The company took this posting down');
      any = true;
    }
    if (any) add(counts, 'closed');
  }
}

/** The id of the posting on this board that a job is known under. */
function postingOn(j: Job, board: string): string | undefined {
  const prefix = scopedId(j.profileId, `${board}:`);
  return [j.id, ...(j.keys ?? [])].find((k) => k.startsWith(prefix))?.slice(prefix.length);
}

/** The site no longer knows the board: the jobs it brought that nobody acted on are set aside with it. */
async function shelve(b: Board, ctx: Ctx) {
  for (const p of ctx.people) {
    for (const j of await jobsOfBoard(p.profileId, b.id)) await patchJob(j.id, shelvePatch, "The company's job board is no longer there");
  }
}

/** The board answers again: the jobs set aside with it come back when their posting is still listed. */
async function unshelve(b: Board, listed: string[], ctx: Ctx) {
  const now = Date.now();
  const open = new Set(listed);
  for (const p of ctx.people) {
    for (const j of await jobsOfBoard(p.profileId, b.id)) {
      const id = postingOn(j, b.id);
      await patchJob(j.id, (cur) => unshelvePatch(cur, !!id && open.has(id), now), "The company's job board is back");
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading one board
// ---------------------------------------------------------------------------------------------------------------------

/** `read`: the board answered. `gone` / `failed`: it did not, and the board carries the reason. `waiting`: nothing could be asked now. `idle`: nothing was due. */
type Read = 'read' | 'gone' | 'failed' | 'waiting' | 'idle';
/** `go` false: the site must be left alone for the rest of this round. */
interface Polled {
  go: boolean;
  read: Read;
  error?: string;
}

/** One request out of a site's budget, or nothing when it has no request or no time left this round. */
async function turn(budget: Budget, ats: BoardAts, url: string, etag?: string, detail?: boolean, post?: unknown): Promise<Asked | undefined> {
  if (budget.left <= 0) return undefined;
  const now = Date.now();
  const wait = hostWait(await stored<HostState>(hostKey(ats)), now);
  if (wait !== 'paused' && now + wait >= budget.until) return undefined;
  budget.left--;
  return ask(ats, url, etag, detail, post);
}

/** A list read that did not work: the board waits longer, or is switched off when the site says twice that it does not exist. Nothing it listed is touched. */
async function listFailed(id: string, o: 'gone' | 'failed', error: string, ctx: Ctx) {
  const now = Date.now();
  const listOn = (await getSettings()).feedDirectory;
  let wentOff = false;
  const saved = await changeBoard(id, (cur) => {
    if (!cur) return undefined;
    const next = afterFailure(cur, o, now, error);
    wentOff = next.tier === 'off' && cur.tier !== 'off';
    if (wentOff) next.shelved = true;
    // While the public list is switched off, a board from it that nobody follows is not read again.
    if (next.origin === 'directory' && !next.pinned && !listOn) delete next.dueAt;
    return next;
  });
  if (!saved) return;
  if (problemShown(saved)) await noteProblem(id);
  await noteWatch(saved, ctx, { lastCheckedAt: now, lastError: error });
  if (!wentOff) return;
  // The board is gone, and so is everything it listed.
  await keepSeen(id, [], [], true, now);
  await shelve(saved, ctx);
  // Said once, for a board that used to work. For one that never did, the person who just added it is told on the spot.
  if (saved.pinned && saved.okAt !== undefined) {
    await logEvent('warn', `${saved.name}'s job board no longer exists at ${SITE[saved.ats]}, so Sobot stopped reading it. Remove the company on the Companies page, or follow it again with the address of its new job board.`);
  }
}

/**
 * Store a good list read. `change` puts what was read onto the row as it is now; then the failure marks go and the board gets its group and its next time.
 * `listed`: the ids the board lists now.
 */
async function goodRead(b: Board, ctx: Ctx, listed: string[], change: (cur: Board) => Board): Promise<Board | undefined> {
  const now = Date.now();
  // Before the row is saved: a worker stopped in between repeats this, and loses nothing.
  if (b.shelved) await unshelve(b, listed, ctx);
  const listOn = await listNow(b, ctx);
  const saved = await changeBoard(b.id, (cur) => {
    if (!cur) return undefined;
    const next: Board = { ...change(cur), okAt: now, fails: 0 };
    delete next.goneAt;
    delete next.error;
    delete next.shelved;
    return settle(next, sched(cur, ctx, listOn), 'next');
  });
  if (!saved) return undefined;
  if (b.error || b.goneAt || b.fails) await forgetProblem(b.id);
  await noteWatch(saved, ctx, { lastCheckedAt: now, lastError: undefined });
  return saved;
}

/** Read the board's list and act on what changed since the last good read. */
async function readList(b: Board, ctx: Ctx, budget: Budget): Promise<Polled> {
  const baseline = isBaseline(b);
  // The filters changed since this board's postings were last checked: every listed posting is checked again, not only the new ones.
  const resift = mustResift(b, ctx.rulesKey, baseline);
  // A board whose postings were not kept, and that would be kept now, needs its whole list and not "nothing changed". So does a board that is checked again.
  const etag = resift || (baseline && tierOf(b, sched(b, ctx)).tier !== 'parked') ? undefined : b.etag;
  const res = await turn(budget, b.ats, listUrl(b), etag, false, listBody(b));
  if (!res) return { go: false, read: 'waiting' };
  if (res.outcome !== 'ok' && res.outcome !== 'same') {
    // Paused or refused: the board is not touched, and the site is left alone.
    if (res.outcome !== 'gone' && res.outcome !== 'failed') return { go: false, read: 'waiting', error: res.error };
    await listFailed(b.id, res.outcome, res.error, ctx);
    // No answer at all means the site or the network is in trouble: the site is left alone for this round instead of timing out on board after board.
    return { go: res.outcome === 'gone' || res.status !== undefined, read: res.outcome, error: res.error };
  }

  const now = Date.now();
  const counts: Counts = {};
  if (res.outcome === 'same') {
    // Nothing changed, which also confirms that what was missing last time is gone.
    const d = diffBoard(b, undefined);
    await keepSeen(b.id, [], d.closed, false, now);
    await closePostings(b, d.closed, ctx, counts);
    await goodRead(b, ctx, b.ids, (cur) => ({ ...cur, gone1: d.gone1, sifted: cur.sifted ?? ctx.rulesKey }));
    await bump(counts);
    return { go: true, read: 'read' };
  }

  let list: ReturnType<typeof parseList>;
  try {
    list = parseList(b.ats, res.body, b.token, b.eu);
  } catch {
    // An answer of another shape is a failed read, never a board without jobs.
    const error = failText(b.ats, 'failed', { why: 'unreadable' });
    await listFailed(b.id, 'failed', error, ctx);
    return { go: true, read: 'failed', error };
  }
  // A list that comes in pages. A board small enough is read whole, page after page. A longer one, or one that is not kept anyway,
  // is known by its first page: the newest postings. Such a read finds what is new and says nothing about what was taken down.
  let partial = false;
  const size = pageSize(b.ats);
  let total = totalAfter(list.total, list.postings.length, list.postings.length, size);
  if (size && total > list.postings.length) {
    if (firstPageOnly(b.ats) || (!b.pinned && (isReposter(b.ats, b.token) || total > ctx.maxOpen)) || total > FEED.pagesMax * size) partial = true;
    else {
      const have = new Set(list.postings.map((p) => p.id));
      for (let from = size; from < total; from += size) {
        const more = await turn(budget, b.ats, listUrl(b, from), undefined, false, listBody(b, from));
        // Half a list is no list: nothing is changed and the board stays due.
        if (!more || more.outcome !== 'ok') return { go: false, read: 'waiting', ...(more && 'error' in more ? { error: more.error } : {}) };
        let page: Posting[];
        try {
          page = parseList(b.ats, more.body, b.token, b.eu).postings;
        } catch {
          const error = failText(b.ats, 'failed', { why: 'unreadable' });
          await listFailed(b.id, 'failed', error, ctx);
          return { go: true, read: 'failed', error };
        }
        if (!page.length) break;
        for (const p of page) {
          if (have.has(p.id)) continue;
          have.add(p.id);
          list.postings.push(p);
        }
        // A site that does not say how many postings there are: a full page means one more, up to the most pages a board is read in.
        if (list.total === undefined) {
          total = totalAfter(undefined, from + page.length, page.length, size);
          if (total > FEED.pagesMax * size) {
            partial = true;
            break;
          }
        }
      }
    }
  }
  const postings = list.postings;
  const open = partial ? total : postings.length;
  const ids = postings.map((p) => p.id);
  const name = b.name === b.token && list.name ? list.name : b.name;
  const tag = (next: Board) => {
    if (res.etag) next.etag = res.etag;
    else delete next.etag;
    if (next.name === next.token) next.name = name;
    return next;
  };

  if (!b.pinned && (isReposter(b.ats, b.token) || open > ctx.maxOpen)) {
    // Too many postings to be a startup (or a reposter): nothing is saved and no ids are kept.
    const large = postings.filter((p) => ctx.people.some((v) => !titleMisfit(p.title, v.settings))).length;
    if (large) add(counts, 'large', large);
    // What was missing last time and still is, is closed before the lists are forgotten.
    if (!baseline && !partial) await closePostings(b, diffBoard(b, ids).closed, ctx, counts);
    // Its postings are kept in the list of all postings all the same, unless it is a job site's worth of them. No ids are kept on the board,
    // so a posting that is not listed any more is closed at once; but not after a read of the first page only, which does not show the older ones.
    if (open <= SEEN_MAX || partial) await keepSeen(b.id, postings.map((p) => seenRow({ id: b.id, name }, listHasText(b.ats) ? withRemote(p) : p, now, true)), [], !partial, now);
    await goodRead(b, ctx, ids, (cur) => {
      const next = tag({ ...cur, ids: [], gone1: [], todo: [], readAt: cur.readAt ?? now, open, fit: 0, sifted: ctx.rulesKey });
      delete next.todoBase;
      return next;
    });
    await bump(counts);
    return { go: true, read: 'read' };
  }

  const d = partial ? diffPartial(b, ids) : diffBoard(b, ids);
  const seen: Board = { ...b, name, open };
  const viewers = viewersOf(seen, ctx);
  const fit = postings.filter((p) => viewers.some((v) => mayFit(p, v.rules))).length;
  const isFresh = new Set(d.fresh);
  const fresh = postings.filter((p) => isFresh.has(p.id));
  if (!baseline && fresh.length) add(counts, 'fresh', fresh.length);
  // A posting the board listed before this read was already open, whether or not its row exists yet.
  await keepSeen(b.id, postings.map((p) => seenRow(seen, listHasText(b.ats) ? withRemote(p) : p, now, baseline || !isFresh.has(p.id))), d.closed, false, now);
  // After a change of filters: the postings that were listed before, looked at once more. What they bring was already open.
  const rest = resift ? postings.filter((p) => !isFresh.has(p.id)) : [];

  let matchAt: number | undefined;
  let todo: string[] = [];
  let todoBase = baseline;
  // The board's postings are checked against today's filters by this read, unless part of that has to wait for the next one.
  let stamped = true;
  if (listHasText(b.ats)) {
    matchAt = await saveFresh(seen, fresh.map(withRemote), baseline, ctx, counts);
    if (rest.length) {
      const again = await saveFresh(seen, rest.map(withRemote), true, ctx, {}, true);
      if (again !== undefined && again > (matchAt ?? 0)) matchAt = again;
    }
  } else {
    // The list has no text: a first look at title, place and (on a first read) age decides which postings get their own read.
    const passed: Posting[] = [];
    const skips: FeedSkip[] = [];
    for (const p of fresh) {
      const who = sift(p, name, viewers, baseline, now, false);
      skips.push(...who.skips);
      if (who.keep.length) passed.push(p);
      else if (who.left) add(counts, who.left);
    }
    // The new postings go first. With none, the older ones that fit now and are no job yet get their own read; with some, they wait for the next read.
    if (rest.length && passed.length) stamped = false;
    else if (rest.length) {
      for (const p of rest) {
        const who = sift(p, name, viewers, true, now, false);
        if (who.keep.length && (await lacksJob(seen, p, who.keep))) passed.push(p);
      }
      todoBase = true;
    }
    const pick = pickTodo(passed);
    todo = pick.ids;
    if (skips.length) await edit<FeedSkip[]>(SKIPS, (ring) => skips.reduce(addSkip, ring ?? []));
    if (pick.dropped) await logEvent('info', `${name} listed ${passed.length} new postings at once that could fit. Sobot reads the newest ${todo.length}; open the company's job board to see the others.`);
  }
  await closePostings(b, d.closed, ctx, counts);

  const saved = await goodRead(b, ctx, [...d.ids, ...d.gone1], (cur) => {
    const next = tag({ ...cur, ids: d.ids, gone1: d.gone1, todo, readAt: cur.readAt ?? now, open, fit });
    if (d.changed) next.changedAt = now;
    if (stamped) next.sifted = ctx.rulesKey;
    if (todo.length) next.todoBase = todoBase;
    else delete next.todoBase;
    if (matchAt !== undefined && matchAt > (cur.matchAt ?? 0)) next.matchAt = matchAt;
    return next;
  });
  await bump(counts);
  if (saved?.todo.length && saved.dueAt !== undefined) return { go: (await readTodo(saved.id, ctx, budget)).go, read: 'read' };
  return { go: true, read: 'read' };
}

/** A posting's own read did not work: the board waits longer, and a posting that fails round after round is given up so the board is not stuck on it. */
async function todoFailed(b: Board, posting: string, error: string, answered: boolean, ctx: Ctx) {
  const now = Date.now();
  const listOn = await listNow(b, ctx);
  let dropped = false;
  const saved = await changeBoard(b.id, (cur) => {
    if (!cur) return undefined;
    let next = afterFailure(cur, 'failed', now, error);
    // Only when the site answered: a network that is down says nothing about the posting.
    if (answered && next.fails >= FEED.todoTries && next.todo[0] === posting) {
      dropped = true;
      next = { ...next, todo: next.todo.slice(1), fails: 0 };
      delete next.error;
      if (!next.todo.length) delete next.todoBase;
      return settle(next, sched(cur, ctx, listOn), 'next');
    }
    if (next.origin === 'directory' && !next.pinned && !listOn) delete next.dueAt;
    return next;
  });
  if (!saved) return;
  if (!dropped) {
    if (problemShown(saved)) await noteProblem(b.id);
    await noteWatch(saved, ctx, { lastCheckedAt: now, lastError: error });
    return;
  }
  await forgetProblem(b.id);
  await logEvent('warn', `Sobot could not read one new posting at ${b.name} in ${FEED.todoTries} tries and left it out. ${error} Open the company's job board to see what it is.`);
}

/** Read the postings that wait for their own read, one by one, saving the board after each so that a stopped worker loses nothing and repeats nothing. */
async function readTodo(id: string, ctx: Ctx, budget: Budget): Promise<Polled> {
  for (;;) {
    const b = await getBoard(id);
    if (!b || b.tier === 'off' || b.dueAt === undefined || !b.todo.length) return { go: true, read: 'read' };
    const posting = b.todo[0];
    const url = detailUrl(b, posting);
    const counts: Counts = {};
    let matchAt: number | undefined;
    let good = false;
    if (url) {
      const res = await turn(budget, b.ats, url, undefined, true);
      if (!res) return { go: false, read: 'waiting' };
      if (res.outcome === 'paused' || res.outcome === 'throttled' || res.outcome === 'blocked') return { go: false, read: 'waiting', error: res.error };
      if (res.outcome === 'failed') {
        await todoFailed(b, posting, res.error, res.status !== undefined, ctx);
        // The board has its longer wait; a site that did not answer at all is left alone for this round.
        return { go: res.status !== undefined, read: 'read' };
      }
      if (res.outcome === 'ok') {
        let p: Posting | undefined;
        try {
          p = withRemote(parseDetail(b.ats, res.body, b.token));
        } catch {
          p = undefined;
        }
        if (!p || p.id !== posting) {
          await todoFailed(b, posting, failText(b.ats, 'failed', { why: 'unreadable' }), true, ctx);
          return { go: true, read: 'read' };
        }
        matchAt = await saveFresh(b, [p], !!b.todoBase, ctx, counts);
        good = true;
      }
      // 'gone': the posting closed between the list and its own read. Only the id goes: this says nothing about the board.
    }
    const listOn = await listNow(b, ctx);
    await changeBoard(id, (cur) => {
      if (!cur) return undefined;
      const next: Board = { ...cur, todo: cur.todo.filter((x) => x !== posting) };
      if (good) {
        next.fails = 0;
        delete next.error;
      }
      if (matchAt !== undefined && matchAt > (cur.matchAt ?? 0)) next.matchAt = matchAt;
      if (!next.todo.length) delete next.todoBase;
      return settle(next, sched(cur, ctx, listOn), next.todo.length ? 'keep' : 'next');
    });
    if (good && b.error) await forgetProblem(id);
    await bump(counts);
  }
}

/** One board, if it is due: the postings waiting for their own read first, else its list. */
async function pollBoard(id: string, ctx: Ctx, budget: Budget): Promise<Polled> {
  const b = await getBoard(id);
  if (!b || b.tier === 'off' || b.dueAt === undefined || b.dueAt > Date.now()) return { go: true, read: 'idle' };
  // Followed since this round began: who follows it decides who its postings are saved for.
  if (b.pinned && !ctx.follows.has(b.id)) ctx.follows = await loadFollows();
  if (!b.pinned && isReposter(b.ats, b.token)) {
    // A board that reposts other employers' jobs is never asked for unless somebody follows it.
    await changeBoard(id, (cur) => cur && settle(cur, sched(cur, ctx), 'keep'));
    return { go: true, read: 'idle' };
  }
  try {
    return b.todo.length ? await readTodo(id, ctx, budget) : await readList(b, ctx, budget);
  } catch (e) {
    // Whatever went wrong on Sobot's side: the board waits as after a failed read, instead of standing first in line every minute.
    const error = `Sobot could not finish reading this board and tries again later (${(e as Error).message}).`;
    // A posting whose own read keeps going wrong is given up after a few tries, as after a failed read: else the board would be stuck on it for good.
    const cur = await getBoard(id).catch(() => undefined);
    if (cur?.todo.length) await todoFailed(cur, cur.todo[0], error, true, ctx).catch(() => {});
    else await listFailed(id, 'failed', error, ctx).catch(() => {});
    return { go: true, read: 'failed', error };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Followed companies
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The board row of a followed company: created, or the row there is marked as followed (see `pinRow`).
 * The jobs this profile already has from the board stop being "from the public list": they are jobs of a company the person follows now.
 */
export async function pinBoard(w: WatchCompany): Promise<Board> {
  const now = Date.now();
  const id = boardId(w.ats, w.token);
  const b = (await changeBoard(id, (cur) => pinRow(cur, w, now)))!;
  await edit<string[]>(PINS, (ids) => (ids?.includes(id) ? undefined : [...(ids ?? []), id]));
  for (const j of await jobsOfBoard(w.profileId, id)) {
    // Not a job that was applied to (or is being applied to): that row is the record of what happened and stays as it is.
    if (j.source === 'board') await patchJob(j.id, (cur) => (cur.source === 'board' && ['new', 'queued', 'skipped'].includes(cur.status) ? { source: 'watchlist' } : undefined));
  }
  return b;
}

/** Nobody follows the board any more (see `unpinRow`). */
async function unpinBoard(id: string, ctx: Ctx) {
  await changeBoard(id, (cur) => (cur?.pinned ? unpinRow(cur, sched(cur, ctx)) : undefined));
  await edit<string[]>(PINS, (ids) => (ids?.includes(id) ? ids.filter((x) => x !== id) : undefined));
}

/**
 * Stop following for one profile, after its row in the list of companies is gone: the board is un-pinned when no other profile follows it.
 * `forget`: also drop a board that only existed because it was followed and was never read (a name that turned out wrong).
 * A Workable board the site does not know is kept either way, so it is never asked for a second time.
 */
export async function dropPin(id: string, forget?: boolean): Promise<void> {
  const ctx = await loadCtx(0);
  if (ctx.follows.has(id)) return;
  await unpinBoard(id, ctx);
  if (!forget) return;
  const d = await db();
  const tx = d.transaction('boards', 'readwrite');
  const b = await tx.store.get(id);
  const drop = !!b && b.origin === 'pin' && !b.pinned && b.readAt === undefined && !(b.ats === 'workable' && b.why === 'gone');
  if (drop) await tx.store.delete(id);
  await tx.done;
  if (drop) await deletePostings(id);
  if (drop) await forgetProblem(id);
}

/** Every followed company has its board, and a board nobody follows any more is un-pinned. The ids are kept, so this never walks the boards store. */
async function syncPins(ctx: Ctx) {
  const want = new Map<string, WatchCompany[]>();
  for (const w of await (await db()).getAll('watch')) {
    // A name of the wrong shape never goes into a request, wherever the row came from.
    if (!BOARD_SITES.includes(w.ats) || !w.token || !boardNameOk(w.ats, w.token)) continue;
    const id = boardId(w.ats, w.token);
    want.set(id, [...(want.get(id) ?? []), w]);
  }
  const have = new Map((await boardsById([...want.keys()])).map((b) => [b.id, b]));
  for (const [id, rows] of want) {
    if (!have.get(id)?.pinned) for (const w of rows) await pinBoard(w);
  }
  const pins = (await stored<string[]>(PINS)) ?? [];
  for (const id of pins) if (!want.has(id)) await unpinBoard(id, ctx);
  const ids = [...want.keys()];
  if (ids.length !== pins.length || ids.some((id) => !pins.includes(id))) await edit<string[]>(PINS, () => ids);
}

// ---------------------------------------------------------------------------------------------------------------------
// A round
// ---------------------------------------------------------------------------------------------------------------------

/** Apply the public-list switch to the boards when it changed, and keep the list itself up to date while it is on. A failure never stops the round. */
async function listSwitch(s: Settings) {
  try {
    const applied = (await stored<boolean>(DIR_ON)) ?? false;
    if (applied !== s.feedDirectory) {
      await setDirectory(s.feedDirectory);
      await local().set({ [DIR_ON]: s.feedDirectory });
    } else if (s.feedDirectory) await refreshDirectory();
  } catch (e) {
    // Once a day is enough: the download is tried again tomorrow, and the boards already known are read meanwhile.
    const today = dayOf(Date.now());
    if ((await stored<string>(DIR_WARNED)) === today) return;
    await local().set({ [DIR_WARNED]: today });
    await logEvent('warn', (e as Error).message);
  }
}

/** One site's share of a round: the boards that are due, hot ones first, one after the other until the requests or the time run out. */
async function lane(ats: BoardAts, ctx: Ctx) {
  const now = Date.now();
  if (hostWait(await stored<HostState>(hostKey(ats)), now) === 'paused') return;
  // A form is open on this site: no list reads there until it is done, so a burst of reads does not bring a robot check onto the form.
  const { jobId } = await getQueue();
  if (jobId) {
    const form = await getJob(jobId);
    if (formOnSite(ats, form && formUrl(form.applyUrl || form.url))) return;
  }
  const slots = slotsFor(ats, ctx.settings.feedPace);
  const budget: Budget = { left: slots, until: ctx.until };
  const [hot, warm, cold, parked, fresh] = await Promise.all((['hot', 'warm', 'cold', 'parked', 'new'] as Tier[]).map((t) => dueBoards(ats, t, now, slots)));
  const slow = [...cold, ...parked].sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  // Boards a job site named since their last read: ahead of their turn, a few each round.
  const nudged = await nudgedBoards(ats, now, slots);
  for (const b of planLane(slots, { hot, warm, slow, fresh, nudged })) {
    if (budget.left <= 0 || Date.now() >= budget.until) break;
    // Its early read is now (or its own turn came first): either way it waits no longer.
    if (b.nudge !== undefined) await changeBoard(b.id, (cur) => cur && takeNudge(cur, Date.now()));
    if (!(await pollBoard(b.id, ctx, budget)).go) break;
  }
}

/** One round, with the lock held. */
async function round(): Promise<FeedRun> {
  const started = Date.now();
  const stop = awake();
  try {
    const first = await loadCtx(FEED.windowMs);
    await syncPins(first);
    await listSwitch(first.settings);
    // Loaded again: the pins may have changed who follows what, and the reading time starts now, not before the public list was looked at.
    const ctx = await loadCtx(FEED.windowMs);
    await Promise.all(BOARD_SITES.map((ats) => lane(ats, ctx).catch((e) => console.error('[sobot] feed', ats, e))));
    await upkeep(ctx).catch((e) => console.error('[sobot] feed upkeep', e));
  } finally {
    stop();
  }
  const now = Date.now();
  return bump({}, { at: now, tookMs: Math.max(1, now - started) });
}

interface Sweep {
  /** The filters this pass is for. */
  key: string;
  /** The id of the last stored posting looked at. */
  after?: string;
  done: number;
  total: number;
  finished?: true;
}

/**
 * Housekeeping at the end of a round, a bounded piece at a time.
 * Once a day, postings taken down long ago leave the list of all postings.
 * After a change of filters, the stored postings are looked through: a board with an open posting that could fit now is read next,
 * and that read checks all its postings again. Other boards pick the change up at their own next read. Nothing is asked of any site here.
 */
async function upkeep(ctx: Ctx): Promise<void> {
  const now = Date.now();
  if ((await stored<string>(PRUNED)) !== dayOf(now)) {
    const gone = await prunePostings(now - ctx.settings.postingsKeepDays * 86_400_000, PRUNE_BATCH);
    const cards = await pruneSightings(now - NUDGE.keepDays * 86_400_000, PRUNE_BATCH);
    if (gone < PRUNE_BATCH && cards < PRUNE_BATCH) await local().set({ [PRUNED]: dayOf(now) });
  }
  let st = await stored<Sweep>(SWEEP);
  // The first round ever: no board was checked under other filters, so there is nothing to look through.
  if (!st) return local().set({ [SWEEP]: { key: ctx.rulesKey, done: 0, total: 0, finished: true } satisfies Sweep });
  if (st.key !== ctx.rulesKey) st = { key: ctx.rulesKey, done: 0, total: await countPostings() };
  else if (st.finished) return;
  const rows = await postingsAfter(st.after, SWEEP_BATCH);
  const rules = ctx.people.map((p) => p.settings);
  const boards = new Set<string>();
  for (const r of rows) if (r.closedAt === undefined && seenFits(r, rules)) boards.add(r.board);
  for (const id of boards) {
    // Due before everything else in its group. Only a board that is read at all, and one that still has to be checked again.
    await changeBoard(id, (b) => (b && b.dueAt !== undefined && b.dueAt > now && b.tier !== 'off' && mustResift(b, ctx.rulesKey, isBaseline(b)) ? { ...b, dueAt: 1 } : undefined));
  }
  const done = st.done + rows.length;
  const more = rows.length === SWEEP_BATCH;
  await local().set({ [SWEEP]: { key: st.key, done, total: Math.max(st.total, done), ...(more ? { after: rows[rows.length - 1].id } : { finished: true as const }) } satisfies Sweep });
}

/**
 * The timer's round: read what is due on the four sites, side by side, for at most `FEED.windowMs`.
 * Returns the day's counters, or null when no round ran: reading is switched off (and this is not `force`), the computer is offline, or a round is already running.
 */
export async function feedTick(force?: boolean): Promise<FeedRun | null> {
  if (!(await getSettings()).feedOn && !force) return null;
  if (navigator.onLine === false) return null;
  const run: FeedRun | null = await navigator.locks.request(ROUND, { ifAvailable: true }, async (lock) => (lock ? round() : null));
  // After the lock is free. Not waited for: one fit score can take a minute.
  if (run) void scoreNext().catch((e) => console.error('[sobot] feed score', e));
  return run;
}

/** "Check now" on the Companies page: every followed board is due now, then one round. Returns how many jobs it kept. */
export async function checkFollowed(): Promise<number> {
  const stop = awake();
  try {
    const before = runOf(await stored<FeedRun>(RUN), Date.now());
    const run: FeedRun = await navigator.locks.request(ROUND, async () => {
      const ctx = await loadCtx(0);
      await syncPins(ctx);
      const now = Date.now();
      for (const id of (await stored<string[]>(PINS)) ?? []) {
        // Not sooner than the site allows for one board (Workable: half an hour).
        await changeBoard(id, (b) => (b?.pinned && b.tier !== 'off' && !(b.okAt !== undefined && now - b.okAt < FEED.minEvery[b.ats]) && !(b.dueAt !== undefined && b.dueAt <= now) ? { ...b, dueAt: now } : undefined));
      }
      return round();
    });
    void scoreNext().catch((e) => console.error('[sobot] feed score', e));
    return run.day === before.day ? Math.max(0, run.kept - before.kept) : run.kept;
  } finally {
    stop();
  }
}

/** One read of one board right now, waiting its turn behind a running round. Says what came of it. */
export async function tryBoard(id: string): Promise<{ board?: Board; read: Read; error?: string }> {
  const stop = awake();
  try {
    return await navigator.locks.request(ROUND, async () => {
      const ctx = await loadCtx(NOW_WINDOW);
      const b = await getBoard(id);
      if (!b) return { read: 'idle' as const };
      const got = await pollBoard(id, ctx, { left: slotsFor(b.ats, ctx.settings.feedPace, NOW_WINDOW), until: ctx.until });
      return { board: await getBoard(id), read: got.read, error: got.error };
    });
  } finally {
    stop();
  }
}

/** One immediate read of one board, waiting its turn behind a running round. Returns the board as it is afterwards. */
export async function readNow(boardId: string): Promise<Board> {
  const { board } = await tryBoard(boardId);
  if (!board) throw new Error('Sobot does not know this board. Add the company again on the Companies page.');
  return board;
}

/**
 * A board seen in a job link becomes a board the feed reads (see `learnRow`). Nothing for a link that names no board, and nothing for a reposter.
 * `hint`: what the job's source knows about the company.
 */
export async function learnBoard(url: string, hint: { name?: string; domain?: string; info?: CompanyInfo } = {}): Promise<Board | undefined> {
  const ref = boardFromUrl(url);
  if (!ref || isReposter(ref.ats, ref.token)) return undefined;
  const now = Date.now();
  return changeBoard(boardId(ref.ats, ref.token), (cur) => learnRow(cur, ref, hint, now));
}

// ---------------------------------------------------------------------------------------------------------------------
// Fit scores
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Give one job its fit score: the newest of the jobs autopilot would queue once scored (`scoreOrder`). One job per call, a limited number a day.
 * The try is counted before the AI is asked, so a worker that stops in the middle cannot score the same job for ever.
 */
export async function scoreNext(): Promise<Job | undefined> {
  return navigator.locks.request('sobot-score', { ifAvailable: true }, async (lock): Promise<Job | undefined> => {
    if (!lock) return undefined;
    const pid = await getActiveProfileId();
    const [s, profile] = await Promise.all([getSettings(pid), getProfile(pid)]);
    if (!aiReady(s) || !(profile.resumeText || hasResume(profile))) return undefined;
    const now = Date.now();
    if (runOf(await stored<FeedRun>(RUN), now).scored >= s.feedScoresPerDay) return undefined;
    // The AI is busy with a form: an application goes first.
    if ((await getQueue()).jobId) return undefined;
    // With the ledger: no score is spent on an opening autopilot may not apply to again.
    const led = ledgerOf(await appliedFor(pid));
    const [job] = scoreOrder(await jobsOf(pid), s, now, led);
    if (!job) return undefined;
    await patchJob(job.id, { scoreTries: (job.scoreTries ?? 0) + 1 });
    await bump({ scored: 1 });
    const stop = awake();
    let scored: Job;
    try {
      scored = await scoreAndStore(job);
    } finally {
      stop();
    }
    if (scored.score === undefined) return scored;
    // It has its score: the count is of tries that failed or were cut short.
    scored = (await patchJob(job.id, { scoreTries: job.scoreTries })) ?? scored;
    if (s.autopilot && autoApply(scored, jobVerdict(scored, s), s, Date.now(), led)) await queueAndApply('1 new job from a company board');
    return scored;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// What the Companies page asks for
// ---------------------------------------------------------------------------------------------------------------------

const row = ({ ids: _ids, gone1: _gone1, todo: _todo, ...rest }: Board): BoardRow => rest;

export async function feedStatus(): Promise<FeedStatus> {
  const pid = await getActiveProfileId();
  const s = await getSettings(pid);
  const now = Date.now();
  const got = await local().get([...BOARD_SITES.map(hostKey), RUN, DIR, SWEEP, SOURCES]);
  const sweep = got[SWEEP] as Sweep | undefined;
  const jobs = await jobsOf(pid);
  const dir = got[DIR] as DirectoryState | undefined;
  return {
    on: s.feedOn,
    directory: s.feedDirectory,
    pace: s.feedPace,
    tiers: await tierCounts(),
    hosts: Object.fromEntries(BOARD_SITES.map((a) => [a, got[hostKey(a)] as HostState | undefined])) as Record<BoardAts, HostState | undefined>,
    lag: lagStats(jobs),
    run: runOf(got[RUN] as FeedRun | undefined, now),
    unscored: scoreOrder(jobs, s, now).length,
    dir: dir && { at: dir.at, rows: dir.rows },
    postings: await countPostings(),
    nudges: await countNudges(),
    ...(got[SOURCES] ? { sources: got[SOURCES] as Record<string, SourceStat> } : {}),
    ...(sweep && !sweep.finished ? { sweep: { done: sweep.done, total: sweep.total } } : {}),
  };
}

/** Boards for the page, at most 100, without their lists of ids. Only `search` walks the store; the others load the rows they name. */
export async function listBoards(filter: 'problems' | 'pinned' | 'hot' | 'search', q?: string): Promise<BoardRow[]> {
  let rows: Board[];
  if (filter === 'problems') {
    const ids = (await stored<string[]>(PROBLEMS)) ?? [];
    // Boards from the public list noted before this rule are left out too.
    rows = (await boardsById(ids)).filter((b) => problemShown(b) && (b.error || (b.tier === 'off' && b.why === 'gone')));
    // A board that was repaired without this list hearing of it is taken off it.
    if (rows.length !== ids.length) {
      const still = new Set(rows.map((b) => b.id));
      await edit<string[]>(PROBLEMS, (cur) => cur?.filter((id) => still.has(id) || !ids.includes(id)));
    }
    rows.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  } else if (filter === 'pinned') rows = await boardsById(((await stored<string[]>(PINS)) ?? []).slice(0, MAX_ROWS));
  else if (filter === 'hot') rows = await scheduledBoards('hot', MAX_ROWS);
  else rows = await searchBoards(q ?? '', MAX_ROWS);
  return rows.slice(0, MAX_ROWS).map(row);
}

/** A button on one board (see `actOn`). "Try again" also reads the board at once. Returns the row as it is afterwards. */
export async function boardAction(id: string, action: 'retry' | 'stop' | 'start' | 'reset'): Promise<BoardRow> {
  const ctx = await loadCtx(0);
  const b = await changeBoard(id, (cur) => cur && actOn(cur, action, sched(cur, ctx)));
  if (!b) throw new Error('Sobot does not know this board any more. Search for it again.');
  // A board the person stopped is no problem any more, and neither is one whose failures were just forgotten, until its next read says otherwise.
  if (action === 'stop' || (!b.error && b.why !== 'gone')) await forgetProblem(id);
  if (action !== 'retry') return row(b);
  return row((await tryBoard(id)).board ?? b);
}

/** Postings the feed left out lately although their title fits, newest first. */
export async function feedSkips(): Promise<FeedSkip[]> {
  return (await stored<FeedSkip[]>(SKIPS)) ?? [];
}
