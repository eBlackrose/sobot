import { describe, expect, it } from 'vitest';
import {
  FEED,
  WORKABLE_GONE,
  actOn,
  addSkip,
  afterFailure,
  classify,
  closePatch,
  dayOf,
  daySummary,
  diffBoard,
  diffPartial,
  emptyRun,
  failText,
  formOnSite,
  gateJob,
  gapFor,
  hostAfter,
  hostWait,
  isBacklog,
  isBaseline,
  keepAtBaseline,
  lagStats,
  listing,
  learnRow,
  nextDue,
  pauseNotice,
  pausedText,
  pickTodo,
  pinRow,
  postingOfJob,
  planLane,
  postingKeys,
  problemShown,
  readAnswer,
  totalAfter,
  reopenPatch,
  retryAfterMs,
  runOf,
  settle,
  shelvePatch,
  siteOf,
  sift,
  slotsFor,
  tierOf,
  unpinRow,
  unshelvePatch,
  waitNote,
  type Outcome,
} from '../../src/shared/feed';
import type { Board, BoardAts, FeedPace, FeedRun, FeedSkip, HostState, Job, Posting } from '../../src/shared/types';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// A local afternoon: days and clock times below read the same in every time zone.
const NOW = new Date(2026, 11, 8, 14, 15).getTime();
/** The dice in the middle: no jitter. */
const mid = () => 0.5;

const board = (p: Partial<Board> = {}): Board => ({ id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme', origin: 'pin', tier: 'hot', ids: [], gone1: [], todo: [], fails: 0, ...p });

describe('pace', () => {
  it('waits the agreed time between two requests to one site', () => {
    const gaps = (pace: FeedPace) => (['greenhouse', 'lever', 'ashby', 'workable'] as BoardAts[]).map((a) => gapFor(a, pace));
    expect(gaps('gentle')).toEqual([3000, 3000, 5000, 20_000]);
    expect(gaps('normal')).toEqual([2000, 2000, 3000, 10_000]);
    expect(gaps('fast')).toEqual([1200, 1200, 2000, 10_000]);
  });
  it('gives each site its requests per round', () => {
    const slots = (pace: FeedPace) => (['greenhouse', 'lever', 'ashby', 'workable'] as BoardAts[]).map((a) => slotsFor(a, pace));
    expect(slots('gentle')).toEqual([13, 13, 8, 2]);
    expect(slots('normal')).toEqual([20, 20, 13, 4]);
    expect(slots('fast')).toEqual([33, 33, 20, 4]);
  });
  it('gives a short round fewer requests, but always one', () => {
    expect(slotsFor('greenhouse', 'gentle', 30_000)).toBe(10);
    expect(slotsFor('workable', 'gentle', 5_000)).toBe(1);
    // Never rounded up: 11 seconds have room for three requests 3 seconds apart, not four.
    expect(slotsFor('greenhouse', 'gentle', 11_000)).toBe(3);
  });
  it('keeps Ashby the slowest of the three big sites and Lever over a second', () => {
    for (const pace of ['gentle', 'normal', 'fast'] as FeedPace[]) {
      expect(gapFor('lever', pace)).toBeGreaterThanOrEqual(1100);
      expect(gapFor('ashby', pace)).toBeGreaterThan(gapFor('greenhouse', pace));
    }
    expect(gapFor('workable', 'gentle')).toBe(20_000);
  });
  it('keeps Lever over a second even when the table is set faster', () => {
    const was = FEED.gapMs.fast.lever;
    FEED.gapMs.fast.lever = 500;
    try {
      expect(gapFor('lever', 'fast')).toBe(1100);
      expect(slotsFor('lever', 'fast')).toBe(36);
    } finally {
      FEED.gapMs.fast.lever = was;
    }
  });
  it('reads a pace it does not know as the gentle one', () => {
    // A setting from a damaged backup must slow the feed down, not stop it or speed it up.
    for (const odd of ['turbo', '', undefined] as unknown as FeedPace[]) {
      expect(gapFor('greenhouse', odd)).toBe(3000);
      expect(gapFor('lever', odd)).toBe(3000);
      expect(slotsFor('workable', odd)).toBe(2);
    }
  });
  it('ends a round and its last request before the next minute starts', () => {
    expect(FEED.windowMs + FEED.timeoutMs).toBeLessThan(MIN);
  });
  it('names the local day', () => {
    expect(dayOf(new Date(2026, 11, 8, 23, 59).getTime())).toBe('2026-12-08');
    expect(dayOf(new Date(2026, 11, 9, 0, 1).getTime())).toBe('2026-12-09');
    expect(dayOf(new Date(2027, 0, 3, 9).getTime())).toBe('2027-01-03');
  });
});

describe('diffBoard: what changed since the last read', () => {
  it('takes every posting of a first read as not seen before', () => {
    expect(diffBoard({ ids: [], gone1: [] }, ['11', '12', '13'])).toEqual({ fresh: ['11', '12', '13'], back: [], closed: [], ids: ['11', '12', '13'], gone1: [], changed: true });
  });
  it('finds nothing new in a 200 with the same ids, in any order', () => {
    const d = diffBoard({ ids: ['11', '12', '13'], gone1: [] }, ['13', '11', '12']);
    expect(d.fresh).toEqual([]);
    expect(d.closed).toEqual([]);
    expect(d.gone1).toEqual([]);
    expect(d.changed).toBe(false);
  });
  it('finds the one new id', () => {
    const d = diffBoard({ ids: ['11', '12'], gone1: [] }, ['14', '11', '12']);
    expect(d.fresh).toEqual(['14']);
    expect(d.ids).toEqual(['14', '11', '12']);
    expect(d.changed).toBe(true);
  });
  it('closes a posting only when it is missing twice in a row', () => {
    const once = diffBoard({ ids: ['11', '12', '13'], gone1: [] }, ['11', '13']);
    expect(once.closed).toEqual([]);
    expect(once.gone1).toEqual(['12']);
    expect(once.ids).toEqual(['11', '13']);
    expect(once.changed).toBe(true);
    const twice = diffBoard(once, ['11', '13']);
    expect(twice.closed).toEqual(['12']);
    expect(twice.gone1).toEqual([]);
    // The list itself is the one of the read before.
    expect(twice.changed).toBe(false);
  });
  it('keeps a posting that was missing once and is back, and does not call it new', () => {
    const once = diffBoard({ ids: ['11', '12', '13'], gone1: [] }, ['11', '13']);
    const again = diffBoard(once, ['11', '12', '13']);
    expect(again.back).toEqual(['12']);
    expect(again.fresh).toEqual([]);
    expect(again.closed).toEqual([]);
    expect(again.gone1).toEqual([]);
    expect(again.ids).toEqual(['11', '12', '13']);
  });
  it('lets a "not changed" answer confirm what was missing, and nothing else', () => {
    expect(diffBoard({ ids: ['11', '13'], gone1: ['12'] }, undefined)).toEqual({ fresh: [], back: [], closed: ['12'], ids: ['11', '13'], gone1: [], changed: false });
    expect(diffBoard({ ids: ['11', '13'], gone1: [] }, undefined)).toEqual({ fresh: [], back: [], closed: [], ids: ['11', '13'], gone1: [], changed: false });
  });
  it('does not close a whole board on one empty list', () => {
    const empty = diffBoard({ ids: ['11', '12'], gone1: [] }, []);
    expect(empty.closed).toEqual([]);
    expect(empty.gone1).toEqual(['11', '12']);
    expect(empty.ids).toEqual([]);
    // The list was only lost for one read.
    const back = diffBoard(empty, ['11', '12']);
    expect(back.closed).toEqual([]);
    expect(back.fresh).toEqual([]);
    expect(back.back).toEqual(['11', '12']);
    // The board really is empty.
    expect(diffBoard(empty, []).closed).toEqual(['11', '12']);
  });
  it('reads a first, empty list as a board without postings', () => {
    expect(diffBoard({ ids: [], gone1: [] }, [])).toEqual({ fresh: [], back: [], closed: [], ids: [], gone1: [], changed: false });
  });
  it('calls a posting new again when it returns after it was closed', () => {
    const once = diffBoard({ ids: ['11', '12'], gone1: [] }, ['11']);
    const twice = diffBoard(once, ['11']);
    expect(diffBoard(twice, ['11', '12']).fresh).toEqual(['12']);
  });
  it('stores an id once when the site lists it twice', () => {
    const d = diffBoard({ ids: [], gone1: [] }, ['11', '11', '12']);
    expect(d.ids).toEqual(['11', '12']);
    expect(d.fresh).toEqual(['11', '12']);
  });
});

describe('tierOf: how often a board is read', () => {
  const f = { now: NOW, maxOpen: 50 };
  const read = { readAt: NOW - 30 * DAY };

  it('reads a known startup often even before it lists a fitting job, but never a large or stopped board', () => {
    expect(tierOf({ ...read }, f).tier).toBe('cold');
    expect(tierOf({ ...read, startup: true }, f).tier).toBe('warm');
    expect(tierOf({ ...read, startup: true, open: 80 }, f)).toEqual({ tier: 'parked', why: 'large' });
    expect(tierOf({ ...read, startup: true, why: 'stopped' }, f).tier).toBe('off');
    expect(tierOf({ startup: true }, f).tier).toBe('new');
  });

  it('leaves a board off that is gone or that the person stopped', () => {
    expect(tierOf({ ...read, why: 'gone' }, f)).toEqual({ tier: 'off', why: 'gone' });
    expect(tierOf({ ...read, why: 'stopped' }, f)).toEqual({ tier: 'off', why: 'stopped' });
  });
  it('reads a followed board often', () => {
    expect(tierOf({ ...read, pinned: true }, f).tier).toBe('hot');
  });
  it('calls a board new until it was read once', () => {
    expect(tierOf({}, f).tier).toBe('new');
  });
  it('parks a board that reposts other employers', () => {
    expect(tierOf(read, { ...f, reposter: true })).toEqual({ tier: 'parked', why: 'reposts' });
  });
  it('parks a board with more postings than a startup has', () => {
    expect(tierOf({ ...read, open: 51 }, f)).toEqual({ tier: 'parked', why: 'large' });
    expect(tierOf({ ...read, open: 50 }, f).tier).toBe('cold');
  });
  it('reads a board often for 14 days after a match, and every half hour for 90', () => {
    expect(tierOf({ ...read, matchAt: NOW - 13 * DAY }, f).tier).toBe('hot');
    expect(tierOf({ ...read, matchAt: NOW - 15 * DAY }, f).tier).toBe('warm');
    expect(tierOf({ ...read, matchAt: NOW - 89 * DAY }, f).tier).toBe('warm');
    expect(tierOf({ ...read, matchAt: NOW - 91 * DAY }, f).tier).toBe('cold');
  });
  it('keeps a board warm while one of its postings could fit', () => {
    expect(tierOf({ ...read, fit: 1 }, f).tier).toBe('warm');
    expect(tierOf({ ...read, fit: 0 }, f).tier).toBe('cold');
  });
  it('reads a board with nothing for this person once a day', () => {
    expect(tierOf({ ...read, open: 12 }, f).tier).toBe('cold');
  });
  it('decides in a fixed order', () => {
    const lately = NOW - DAY;
    // Stopped wins over followed.
    expect(tierOf({ ...read, why: 'stopped', pinned: true, matchAt: lately }, f).tier).toBe('off');
    // Followed wins over large, over reposting and over never read.
    expect(tierOf({ ...read, pinned: true, open: 4000 }, f).tier).toBe('hot');
    expect(tierOf({ ...read, pinned: true }, { ...f, reposter: true }).tier).toBe('hot');
    expect(tierOf({ pinned: true }, f).tier).toBe('hot');
    // Never read wins over what an old row may still say.
    expect(tierOf({ open: 4000, matchAt: lately }, f).tier).toBe('new');
    // A reposter is parked for that, whatever its size, and a match does not bring it back.
    expect(tierOf({ ...read, open: 4000, matchAt: lately }, { ...f, reposter: true })).toEqual({ tier: 'parked', why: 'reposts' });
    // Large wins over a match.
    expect(tierOf({ ...read, open: 4000, matchAt: lately, fit: 3 }, f)).toEqual({ tier: 'parked', why: 'large' });
    // A fresh match wins over a posting that could fit.
    expect(tierOf({ ...read, matchAt: lately, fit: 3 }, f).tier).toBe('hot');
  });
  it('clears the old reason when a parked board shrinks', () => {
    const was = board({ ...read, origin: 'directory', tier: 'parked', why: 'large', open: 20 });
    const now = { ...was, ...tierOf(was, f) };
    expect(now.tier).toBe('cold');
    expect(now.why).toBeUndefined();
  });
});

describe('nextDue: when a board is read next', () => {
  const due = (p: Partial<Board>, rand = mid) => (nextDue(board(p), NOW, rand) as number) - NOW;

  it('uses the interval of the group', () => {
    expect(due({ tier: 'hot' })).toBe(2 * MIN);
    expect(due({ tier: 'warm' })).toBe(15 * MIN);
    expect(due({ tier: 'cold' })).toBe(DAY);
    expect(due({ tier: 'parked' })).toBe(14 * DAY);
  });
  it('makes a never-read board due now and gives a board that is off no time', () => {
    expect(nextDue(board({ tier: 'new' }), NOW, mid)).toBe(NOW);
    expect(nextDue(board({ tier: 'off' }), NOW, mid)).toBeUndefined();
    expect(nextDue(board({ tier: 'off', fails: 4 }), NOW, mid)).toBeUndefined();
  });
  it('reads a count of failures that makes no sense as none', () => {
    for (const fails of [undefined, NaN, -1] as number[]) {
      expect(nextDue(board({ tier: 'new', fails }), NOW, mid)).toBe(NOW);
      expect(due({ tier: 'hot', fails })).toBe(2 * MIN);
    }
  });
  it('moves the interval 10 percent either way, and no more', () => {
    expect(due({ tier: 'warm' }, () => 0)).toBe(13.5 * MIN);
    expect(due({ tier: 'warm' }, () => 1)).toBe(16.5 * MIN);
    for (let i = 0; i < 200; i++) {
      const d = (nextDue(board({ tier: 'warm' }), NOW) as number) - NOW;
      expect(d).toBeGreaterThanOrEqual(13.5 * MIN);
      expect(d).toBeLessThanOrEqual(16.5 * MIN);
    }
  });
  it('doubles the wait for each failed read in a row, up to a day', () => {
    expect(due({ tier: 'hot', fails: 1 })).toBe(4 * MIN);
    expect(due({ tier: 'hot', fails: 2 })).toBe(8 * MIN);
    expect(due({ tier: 'hot', fails: 3 })).toBe(16 * MIN);
    expect(due({ tier: 'warm', fails: 2 })).toBe(HOUR);
    expect(due({ tier: 'hot', fails: 10 })).toBe(DAY);
    expect(due({ tier: 'hot', fails: 500 })).toBe(DAY);
  });
  it('never reads a slow board sooner because it failed', () => {
    expect(due({ tier: 'cold', fails: 3 })).toBe(DAY);
    expect(due({ tier: 'parked', fails: 1 })).toBe(14 * DAY);
  });
  it('does not ask again at once for a never-read board whose first read failed', () => {
    expect(due({ tier: 'new', fails: 1 })).toBe(4 * MIN);
    expect(due({ tier: 'new', fails: 2 })).toBe(8 * MIN);
  });
  it('never reads one Workable board more often than every 30 minutes, nor one Ashby board more often than every 2', () => {
    expect(due({ ats: 'workable', tier: 'hot' })).toBe(30 * MIN);
    // Even with the dice at their lowest.
    expect(due({ ats: 'workable', tier: 'hot' }, () => 0)).toBe(30 * MIN);
    expect(due({ ats: 'workable', tier: 'hot' }, () => 1)).toBe(33 * MIN);
    expect(due({ ats: 'workable', tier: 'warm' })).toBe(30 * MIN);
    expect(due({ ats: 'workable', tier: 'cold' })).toBe(DAY);
    expect(due({ ats: 'workable', tier: 'hot', fails: 1 })).toBe(HOUR);
    expect(due({ ats: 'ashby', tier: 'hot' })).toBe(2 * MIN);
    for (const tier of ['hot', 'warm', 'cold', 'parked'] as const) expect(due({ ats: 'ashby', tier }, () => 0)).toBeGreaterThanOrEqual(2 * MIN);
  });
  it('holds Ashby to 2 minutes even when hot boards are set to be read every minute', () => {
    const was = FEED.every.hot;
    FEED.every.hot = MIN;
    try {
      expect(due({ ats: 'ashby', tier: 'hot' })).toBe(2 * MIN);
      expect(due({ ats: 'ashby', tier: 'hot' }, () => 0)).toBe(2 * MIN);
      expect(due({ ats: 'greenhouse', tier: 'hot' })).toBe(MIN);
    } finally {
      FEED.every.hot = was;
    }
  });
});

describe('planLane: which boards a site reads in one round', () => {
  const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
  const full = () => ({ hot: many('h', 50), warm: many('w', 50), slow: many('s', 50), fresh: many('n', 50) });
  /** How many of each group were picked: [hot, warm, slow, never read]. */
  const mix = (xs: string[]) => ['h', 'w', 's', 'n'].map((p) => xs.filter((x) => x.startsWith(p)).length);

  it('splits a busy lane 60, 30 and 10 percent, and the 10 percent go to never-read boards first', () => {
    expect(mix(planLane(20, full()))).toEqual([12, 6, 0, 2]);
    expect(mix(planLane(13, full()))).toEqual([8, 4, 0, 1]);
    expect(mix(planLane(33, full()))).toEqual([20, 10, 0, 3]);
    // Without never-read boards the same share is for the slow ones.
    expect(mix(planLane(20, { ...full(), fresh: [] }))).toEqual([12, 6, 2, 0]);
    expect(mix(planLane(13, { ...full(), fresh: [] }))).toEqual([8, 4, 1, 0]);
    expect(mix(planLane(33, { ...full(), fresh: [] }))).toEqual([20, 10, 3, 0]);
  });
  it('does not make the first pass over thousands of new boards wait behind overdue cold ones', () => {
    // Every cold board is overdue and the list just brought thousands of new ones: the new ones still get their slots every round.
    const plan = planLane(13, { hot: many('h', 3), warm: many('w', 2), slow: many('s', 5000), fresh: many('n', 5000) });
    expect(mix(plan)).toEqual([3, 2, 2, 6]);
    expect(plan).toEqual(['h1', 'h2', 'h3', 'w1', 'w2', ...many('n', 6), 's1', 's2']);
  });
  it('always leaves a slot for the boards that are not hot or warm, and one for the hot ones', () => {
    expect(mix(planLane(8, full()))).toEqual([5, 2, 0, 1]);
    expect(mix(planLane(4, full()))).toEqual([2, 1, 0, 1]);
    expect(mix(planLane(2, full()))).toEqual([1, 0, 0, 1]);
    expect(mix(planLane(8, { ...full(), fresh: [] }))).toEqual([5, 2, 1, 0]);
    expect(mix(planLane(4, { ...full(), fresh: [] }))).toEqual([2, 1, 1, 0]);
    expect(mix(planLane(2, { ...full(), fresh: [] }))).toEqual([1, 0, 1, 0]);
  });
  it('gives a single slot to a hot board, and to the others only when no hot board is due', () => {
    expect(planLane(1, full())).toEqual(['h1']);
    expect(planLane(1, { ...full(), hot: [] })).toEqual(['w1']);
    expect(planLane(1, { ...full(), hot: [], warm: [] })).toEqual(['n1']);
    expect(planLane(1, { hot: [], warm: [], slow: many('s', 5), fresh: [] })).toEqual(['s1']);
  });
  it('reads hot boards first and each group longest overdue first', () => {
    expect(planLane(4, full())).toEqual(['h1', 'h2', 'w1', 'n1']);
    expect(planLane(4, { ...full(), fresh: [] })).toEqual(['h1', 'h2', 'w1', 's1']);
  });
  it('gives what never-read boards do not use to the slow boards', () => {
    expect(mix(planLane(20, { ...full(), fresh: [] }))).toEqual([12, 6, 2, 0]);
    expect(mix(planLane(20, { ...full(), fresh: ['n1'] }))).toEqual([12, 6, 1, 1]);
  });
  it('passes unused slots on to the next group', () => {
    // Two hot boards due: warm gets the other ten.
    expect(mix(planLane(20, { ...full(), hot: many('h', 2) }))).toEqual([2, 16, 0, 2]);
    // One warm board due: the never-read boards get the other five.
    expect(mix(planLane(20, { ...full(), warm: ['w1'] }))).toEqual([12, 1, 0, 7]);
    expect(mix(planLane(20, { ...full(), warm: ['w1'], fresh: [] }))).toEqual([12, 1, 7, 0]);
  });
  it('gives slots nobody down the line used back to hot', () => {
    expect(mix(planLane(20, { hot: many('h', 50), warm: [], slow: [], fresh: [] }))).toEqual([20, 0, 0, 0]);
    expect(mix(planLane(20, { hot: many('h', 50), warm: many('w', 2), slow: [], fresh: many('n', 3) }))).toEqual([15, 2, 0, 3]);
    // And from there on to warm again.
    expect(mix(planLane(20, { hot: many('h', 13), warm: many('w', 50), slow: [], fresh: [] }))).toEqual([13, 7, 0, 0]);
  });
  it('lets never-read boards take at most half the slots, even in an idle lane', () => {
    const idle = { hot: [], warm: [], slow: [], fresh: many('n', 50) };
    expect(planLane(13, idle)).toEqual(many('n', 6));
    expect(planLane(20, idle)).toHaveLength(10);
    expect(planLane(2, idle)).toHaveLength(1);
    expect(mix(planLane(20, { hot: many('h', 3), warm: [], slow: [], fresh: many('n', 50) }))).toEqual([3, 0, 0, 10]);
    // While hot boards wait, never-read boards only get what warm left.
    expect(mix(planLane(20, { ...full(), warm: [], slow: [] }))).toEqual([12, 0, 0, 8]);
    // The other half of an idle lane is for the slow boards.
    expect(mix(planLane(20, { hot: [], warm: [], slow: many('s', 50), fresh: many('n', 50) }))).toEqual([0, 0, 10, 10]);
  });
  it('never plans more requests than the lane has slots', () => {
    for (let slots = 0; slots <= 40; slots++) expect(planLane(slots, full())).toHaveLength(slots);
    expect(planLane(0, full())).toEqual([]);
    expect(planLane(-3, full())).toEqual([]);
    expect(planLane(NaN, full())).toEqual([]);
    // Part of a slot is no slot.
    expect(planLane(2.9, full())).toHaveLength(2);
    expect(planLane(0.9, full())).toEqual([]);
  });
  it('holds its rules for any mix of due boards', () => {
    // The same made-up mixes on every run.
    let seed = 7;
    const upTo = (n: number) => (seed = (seed * 16807) % 2147483647) % (n + 1);
    for (let i = 0; i < 400; i++) {
      const slots = upTo(36);
      const due = { hot: many('h', upTo(3) ? upTo(40) : 0), warm: many('w', upTo(3) ? upTo(40) : 0), slow: many('s', upTo(3) ? upTo(40) : 0), fresh: many('n', upTo(3) ? upTo(60) : 0) };
      const plan = planLane(slots, due);
      const [hot, warm, slow, fresh] = mix(plan);
      const firstReads = Math.min(due.fresh.length, Math.max(1, Math.floor(slots / 2)));
      // No slot is left empty while a board that may be read waits, and none is planned beyond the slots.
      expect(plan).toHaveLength(Math.min(slots, due.hot.length + due.warm.length + due.slow.length + firstReads));
      expect(new Set(plan).size).toBe(plan.length);
      expect(fresh).toBeLessThanOrEqual(firstReads);
      // Hot boards get at least half the lane when they need it; the boards that are neither hot nor warm are never shut out.
      expect(hot).toBeGreaterThanOrEqual(Math.min(due.hot.length, Math.floor(slots / 2)));
      if (slots > 1 && due.slow.length + due.fresh.length) expect(slow + fresh).toBeGreaterThanOrEqual(1);
      // Never-read boards come before slow ones: a slow board is only read with a slot no never-read board could take.
      if (slots > 1 && due.fresh.length) expect(fresh).toBeGreaterThanOrEqual(1);
      if (slow) expect(fresh).toBe(firstReads);
      // Each group is read from its front: longest overdue first.
      expect(plan).toEqual([...due.hot.slice(0, hot), ...due.warm.slice(0, warm), ...due.fresh.slice(0, fresh), ...due.slow.slice(0, slow)]);
    }
  });
  it('plans every due board when there are fewer than slots', () => {
    expect(planLane(20, { hot: ['h1'], warm: ['w1', 'w2'], slow: ['s1'], fresh: ['n1'] })).toEqual(['h1', 'w1', 'w2', 'n1', 's1']);
    expect(planLane(20, { hot: [], warm: [], slow: [], fresh: [] })).toEqual([]);
  });
  it('never plans a board twice, and a repeat does not use up a slot', () => {
    expect(planLane(4, { hot: ['a', 'a', 'b'], warm: ['a', 'c'], slow: ['b', 'd'], fresh: ['d'] })).toEqual(['a', 'b', 'c', 'd']);
    // Rows of the same board from two reads of the database are one board.
    const acme = board({ id: 'lever:acme' });
    const young = board({ id: 'lever:youngco' });
    expect(planLane(13, { hot: [acme, young], warm: [], slow: [{ ...acme }], fresh: [{ ...young }] }).map((b) => b.id)).toEqual(['lever:acme', 'lever:youngco']);
  });
});

describe('classify: what an answer means', () => {
  it('reads a list only from a 200 that is JSON', () => {
    expect(classify(200, 'application/json')).toBe('ok');
    expect(classify(200, 'application/json; charset=utf-8')).toBe('ok');
    // Sites may spell the type in any case.
    expect(classify(200, 'Application/JSON; Charset=UTF-8')).toBe('ok');
    expect(classify(200, 'Text/HTML')).toBe('blocked');
  });
  it('takes a web page where a list was expected as a block, never as "no jobs"', () => {
    expect(classify(200, 'text/html; charset=utf-8')).toBe('blocked');
    expect(classify(200, 'text/plain')).toBe('failed');
    expect(classify(200, null)).toBe('failed');
    expect(classify(200)).toBe('failed');
  });
  it('knows "not changed"', () => {
    expect(classify(304, null)).toBe('same');
  });
  it('knows a board that does not exist', () => {
    expect(classify(404, 'application/json')).toBe('gone');
    expect(classify(410, 'text/html')).toBe('gone');
  });
  it('knows a site that asks for less', () => {
    expect(classify(429, 'application/json')).toBe('throttled');
    expect(classify(503, 'text/html')).toBe('throttled');
  });
  it('knows a refusal and a bot check', () => {
    expect(classify(401, 'application/json')).toBe('blocked');
    expect(classify(403, 'text/html')).toBe('blocked');
    // A challenge header decides, whatever the status says.
    expect(classify(503, 'text/html', true)).toBe('blocked');
    expect(classify(429, 'application/json', true)).toBe('blocked');
    expect(classify(200, 'application/json', true)).toBe('blocked');
  });
  it('takes everything else as a failed read', () => {
    expect(classify(0)).toBe('failed');
    expect(classify(500, 'text/html')).toBe('failed');
    expect(classify(502, 'application/json')).toBe('failed');
    expect(classify(400, 'application/json')).toBe('failed');
    expect(classify(204, 'application/json')).toBe('failed');
  });
});

describe('hostAfter and hostWait: one site, one request at a time', () => {
  const after = (h: HostState | undefined, o: Outcome, at: number, x: { status?: number; retryAfterMs?: number; detail?: boolean; jitterMs?: number } = {}, ats: BoardAts = 'greenhouse') => hostAfter(h, ats, o, at, { gapMs: 3000, ...x });
  const pause = (h: HostState) => (h.pausedUntil as number) - (h.lastAt as number);

  it('starts a state at the first request and sets the gap', () => {
    expect(after(undefined, 'ok', NOW, { status: 200, jitterMs: 250 })).toEqual({ nextAt: NOW + 3250, strikes: 0, lastAt: NOW, lastStatus: 200, day: '2026-12-08', ok: 1, same: 0, failed: 0, details: 0, cleanSince: NOW });
    expect(after(undefined, 'ok', NOW).nextAt).toBe(NOW + 3000);
  });
  it('counts each kind of answer of the day', () => {
    let h = after(undefined, 'ok', NOW, { status: 200 });
    h = after(h, 'same', NOW + 3000, { status: 304 });
    h = after(h, 'same', NOW + 6000, { status: 304 });
    h = after(h, 'ok', NOW + 9000, { status: 200, detail: true });
    h = after(h, 'failed', NOW + 12_000, { status: 0 });
    h = after(h, 'gone', NOW + 15_000, { status: 404 });
    h = after(h, 'failed', NOW + 18_000, { status: 500, detail: true });
    expect([h.ok, h.same, h.failed, h.details]).toEqual([1, 2, 3, 1]);
    expect(h.lastStatus).toBe(500);
    expect(h.lastAt).toBe(NOW + 18_000);
    expect(h.cleanSince).toBe(NOW);
  });
  it('starts the counters again at local midnight and keeps the rest', () => {
    const evening = new Date(2026, 11, 8, 23, 59, 50).getTime();
    const morning = new Date(2026, 11, 9, 0, 0, 10).getTime();
    let h = after(undefined, 'ok', evening);
    h = after(h, 'same', evening + 3000);
    h = after(h, 'ok', evening + 5000, { detail: true });
    h = after(h, 'failed', evening + 7000);
    expect([h.ok, h.same, h.failed, h.details]).toEqual([1, 1, 1, 1]);
    h = after(h, 'same', morning);
    expect(h.day).toBe('2026-12-09');
    expect([h.ok, h.same, h.failed, h.details]).toEqual([0, 1, 0, 0]);
    expect(h.cleanSince).toBe(evening);
  });
  it('does not pause a site for a failed read or a missing board', () => {
    for (const o of ['ok', 'same', 'gone', 'failed'] as Outcome[]) {
      const h = after(undefined, o, NOW);
      expect(h.pausedUntil).toBeUndefined();
      expect(h.strikes).toBe(0);
      expect(h.reason).toBeUndefined();
    }
  });
  it('pauses 15 minutes after a 429 and says so in plain words', () => {
    const h = after(after(undefined, 'ok', NOW - 3000), 'throttled', NOW, { status: 429 });
    expect(h.pausedUntil).toBe(NOW + 15 * MIN);
    expect(h.strikes).toBe(1);
    expect(h.failed).toBe(1);
    expect(h.cleanSince).toBe(NOW);
    expect(h.reason).toBe('Greenhouse said too many requests (429). Sobot waits until 14:30 and then tries again.');
    expect(after(undefined, 'throttled', NOW, { status: 503 }, 'ashby').reason).toBe('Ashby said it is too busy (503). Sobot waits until 14:30 and then tries again.');
  });
  it('says tomorrow when the pause ends after midnight', () => {
    const late = new Date(2026, 11, 8, 23, 50).getTime();
    expect(after(undefined, 'throttled', late, { status: 429 }, 'lever').reason).toBe('Lever said too many requests (429). Sobot waits until 00:05 tomorrow and then tries again.');
  });
  it('starts Workable at an hour', () => {
    expect(pause(after(undefined, 'throttled', NOW, { status: 429 }, 'workable'))).toBe(HOUR);
  });
  it('doubles the pause at each refusal in a row, up to 6 hours', () => {
    const pauses: number[] = [];
    let h: HostState | undefined;
    let t = NOW;
    for (let i = 0; i < 7; i++) {
      h = after(h, 'throttled', t, { status: 429 });
      pauses.push(pause(h) / MIN);
      // The next request goes out a minute after the pause and is refused again.
      t = (h.pausedUntil as number) + MIN;
    }
    expect(pauses).toEqual([15, 30, 60, 120, 240, 360, 360]);
    expect(h?.strikes).toBe(7);

    let w = after(undefined, 'throttled', NOW, { status: 429 }, 'workable');
    w = after(w, 'throttled', (w.pausedUntil as number) + MIN, { status: 429 }, 'workable');
    expect(pause(w)).toBe(2 * HOUR);
  });
  it('keeps doubling when good answers came in between', () => {
    let h = after(undefined, 'throttled', NOW, { status: 429 });
    const t = (h.pausedUntil as number) + MIN;
    h = after(h, 'ok', t, { status: 200 });
    expect(h.strikes).toBe(1);
    expect(h.reason).toBeUndefined();
    expect(hostWait(h, t + 3000)).toBe(0);
    h = after(h, 'throttled', t + HOUR, { status: 429 });
    expect(pause(h)).toBe(30 * MIN);
  });
  it('pauses 6 hours at once after a bot check or a refusal', () => {
    const page = after(undefined, 'blocked', NOW, { status: 200 });
    expect(pause(page)).toBe(6 * HOUR);
    expect(page.reason).toBe('Greenhouse showed a check for robots instead of its job list. Sobot waits until 20:15 and then tries again.');
    const no = after(undefined, 'blocked', NOW, { status: 403 }, 'workable');
    expect(pause(no)).toBe(6 * HOUR);
    expect(no.reason).toBe('Workable refused the request (403). Sobot waits until 20:15 and then tries again.');
  });
  it('ignores Retry-After 0 and other short values', () => {
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 0 }))).toBe(15 * MIN);
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 30_000 }))).toBe(15 * MIN);
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 0 }, 'workable'))).toBe(HOUR);
    expect(pause(after(undefined, 'blocked', NOW, { status: 403, retryAfterMs: HOUR }))).toBe(6 * HOUR);
    // A header that could not be read as a time, or a date in the past.
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: NaN }))).toBe(15 * MIN);
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: -5 * HOUR }))).toBe(15 * MIN);
  });
  it('gives a reason for every kind of refusal', () => {
    expect(after(undefined, 'throttled', NOW).reason).toBe('Greenhouse asked Sobot to slow down. Sobot waits until 14:30 and then tries again.');
    expect(after(undefined, 'blocked', NOW, { status: 401 }, 'lever').reason).toBe('Lever refused the request (401). Sobot waits until 20:15 and then tries again.');
    // A challenge that comes with a 503 is a bot check, not a busy site.
    expect(after(undefined, 'blocked', NOW, { status: 503 }, 'ashby').reason).toBe('Ashby showed a check for robots instead of its job list. Sobot waits until 20:15 and then tries again.');
  });
  it('honours a Retry-After longer than its own pause, up to a day', () => {
    const h = after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 2 * HOUR });
    expect(pause(h)).toBe(2 * HOUR);
    expect(h.reason).toContain('until 16:15');
    expect(pause(after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 3 * DAY }))).toBe(DAY);
  });
  it('forgets the refusals after 6 hours without one', () => {
    let h = after(undefined, 'throttled', NOW, { status: 429 });
    const free = h.pausedUntil as number;
    // Not yet 6 hours since the pause ended: the next refusal is the second in a row.
    expect(pause(after(h, 'throttled', free + 6 * HOUR - MIN, { status: 429 }))).toBe(30 * MIN);
    // 6 hours: it is a first one again.
    const first = after(h, 'throttled', free + 6 * HOUR, { status: 429 });
    expect(first.strikes).toBe(1);
    expect(pause(first)).toBe(15 * MIN);
    // A good answer after that time shows a clean state.
    h = after(h, 'ok', free + 6 * HOUR, { status: 200 });
    expect(h.strikes).toBe(0);
    expect(h.pausedUntil).toBeUndefined();
    expect(h.cleanSince).toBe(NOW);
  });
  it('does not count the paused hours as quiet ones', () => {
    // 6 hours paused after a bot check; refused again a minute later: that is the second in a row, not a first one.
    const h = after(undefined, 'blocked', NOW, { status: 403 });
    const free = h.pausedUntil as number;
    const again = after(h, 'throttled', free + MIN, { status: 429 });
    expect(again.strikes).toBe(2);
    expect(pause(again)).toBe(30 * MIN);
    // The same when a good answer came first: the end of the pause is still known.
    const good = after(h, 'ok', free + MIN, { status: 200 });
    expect(hostWait(good, free + 2 * MIN)).toBe(0);
    expect(pause(after(good, 'throttled', free + 2 * MIN, { status: 429 }))).toBe(30 * MIN);
  });
  it('never lets a later refusal shorten a pause that is already running', () => {
    // A bot check paused the site for 6 hours. An answer that was still on its way then says 429: that is 30 minutes by itself.
    const bot = after(undefined, 'blocked', NOW, { status: 403 });
    const late = after(bot, 'throttled', NOW + 2000, { status: 429 });
    expect(late.pausedUntil).toBe(NOW + 6 * HOUR);
    expect(late.strikes).toBe(2);
    expect(late.reason).toBe(bot.reason);
    expect(hostWait(late, NOW + HOUR)).toBe('paused');
    // The same for a pause the site asked for.
    const asked = after(undefined, 'throttled', NOW, { status: 429, retryAfterMs: 20 * HOUR });
    expect(after(asked, 'throttled', NOW + 2000, { status: 429 }).pausedUntil).toBe(NOW + 20 * HOUR);
    // A refusal that asks for more still makes the pause longer, and says why.
    const longer = after(after(undefined, 'throttled', NOW, { status: 429 }), 'blocked', NOW + 2000, { status: 403 });
    expect(longer.pausedUntil).toBe(NOW + 2000 + 6 * HOUR);
    expect(longer.reason).toBe('Greenhouse refused the request (403). Sobot waits until 20:15 and then tries again.');
  });
  it('keeps a running pause and its reason when a good answer comes in late', () => {
    const h = after(undefined, 'throttled', NOW, { status: 429 });
    const late = after(h, 'ok', NOW + 2000, { status: 200 });
    expect(late.pausedUntil).toBe(NOW + 15 * MIN);
    expect(late.reason).toBe(h.reason);
    expect(hostWait(late, NOW + 5000)).toBe('paused');
    // Once the pause is over, the first answer takes the reason away.
    expect(after(late, 'ok', NOW + 16 * MIN, { status: 200 }).reason).toBeUndefined();
  });
  it('tells how long to wait before the next request', () => {
    expect(hostWait(undefined, NOW)).toBe(0);
    const h = after(undefined, 'ok', NOW, { jitterMs: 200 });
    expect(hostWait(h, NOW)).toBe(3200);
    expect(hostWait(h, NOW + 1000)).toBe(2200);
    expect(hostWait(h, NOW + 3200)).toBe(0);
    expect(hostWait(h, NOW + HOUR)).toBe(0);
  });
  it('says paused until the pause is over', () => {
    const h = after(undefined, 'throttled', NOW, { status: 429 });
    expect(hostWait(h, NOW + 3000)).toBe('paused');
    expect(hostWait(h, NOW + 15 * MIN - 1)).toBe('paused');
    expect(hostWait(h, NOW + 15 * MIN)).toBe(0);
  });
});

describe('afterFailure: a board whose read did not work', () => {
  const lists = { ids: ['11', '12'], gone1: ['13'], todo: ['12'] };

  it('switches a Workable board off at the first "not found"', () => {
    const b = afterFailure(board({ ats: 'workable', id: 'workable:acme', dueAt: NOW, ...lists }), 'gone', NOW, 'Workable does not know this board.');
    expect(b.tier).toBe('off');
    expect(b.why).toBe('gone');
    expect('dueAt' in b).toBe(false);
    expect(b.error).toBe('Workable does not know this board.');
    expect(b).toMatchObject(lists);
  });
  it('asks once more a day later on the other sites, then switches the board off', () => {
    const first = afterFailure(board({ ats: 'ashby', id: 'ashby:acme', tier: 'warm', dueAt: NOW, ...lists }), 'gone', NOW, 'Ashby does not know this board.');
    expect(first.tier).toBe('warm');
    expect(first.why).toBeUndefined();
    expect(first.goneAt).toBe(NOW);
    expect(first.dueAt).toBe(NOW + DAY);
    expect(first.error).toBe('Ashby does not know this board.');

    const second = afterFailure(first, 'gone', NOW + DAY, 'Ashby does not know this board.');
    expect(second.tier).toBe('off');
    expect(second.why).toBe('gone');
    expect('dueAt' in second).toBe(false);
    expect(second.goneAt).toBe(NOW);
    expect(second).toMatchObject(lists);
  });
  it('does not switch a board off for two "not found" answers within a day', () => {
    const first = afterFailure(board({ pinned: true, dueAt: NOW, ...lists }), 'gone', NOW, 'Greenhouse does not know this board.');
    // The person presses "Check now" five minutes later, while the site still answers "not found".
    const again = afterFailure({ ...first, dueAt: NOW + 5 * MIN }, 'gone', NOW + 5 * MIN, 'Greenhouse does not know this board.');
    expect(again.tier).toBe('hot');
    expect(again.why).toBeUndefined();
    expect(again.goneAt).toBe(NOW);
    expect(again.dueAt).toBe(NOW + DAY);
    expect(again).toMatchObject(lists);
    // One minute short of a day is still too soon; a day after the first answer it counts.
    expect(afterFailure(again, 'gone', NOW + DAY - MIN, 'Greenhouse does not know this board.').tier).toBe('hot');
    const off = afterFailure(again, 'gone', NOW + DAY, 'Greenhouse does not know this board.');
    expect(off.tier).toBe('off');
    expect(off.why).toBe('gone');
    expect('dueAt' in off).toBe(false);
  });
  it('takes a "not found" as the first one again when the board was read after the last one', () => {
    // The board answered "not found" a month ago and has been read every day since.
    const b = afterFailure(board({ ats: 'lever', id: 'lever:acme', goneAt: NOW - 30 * DAY, okAt: NOW - DAY }), 'gone', NOW, 'Lever does not know this board.');
    expect(b.tier).toBe('hot');
    expect(b.why).toBeUndefined();
    expect(b.goneAt).toBe(NOW);
    expect(b.dueAt).toBe(NOW + DAY);
    // Without a read in between, the old answer still counts.
    expect(afterFailure(board({ ats: 'lever', id: 'lever:acme', goneAt: NOW - 30 * DAY, okAt: NOW - 31 * DAY }), 'gone', NOW, 'Lever does not know this board.').tier).toBe('off');
  });
  it('gives a board that is off no time to be read', () => {
    const stopped = board({ tier: 'off', why: 'stopped' });
    const gone = afterFailure(stopped, 'gone', NOW, 'Greenhouse does not know this board.');
    expect(gone.tier).toBe('off');
    expect('dueAt' in gone).toBe(false);
    const failed = afterFailure({ ...stopped, dueAt: NOW }, 'failed', NOW, 'No network.', mid);
    expect(failed.tier).toBe('off');
    expect('dueAt' in failed).toBe(false);
  });
  it('waits twice as long after each failed read and never switches the board off', () => {
    let b = board({ dueAt: NOW, ...lists });
    b = afterFailure(b, 'failed', NOW, 'Greenhouse did not answer in time.', mid);
    expect(b.fails).toBe(1);
    expect(b.dueAt).toBe(NOW + 4 * MIN);
    expect(b.error).toBe('Greenhouse did not answer in time.');
    b = afterFailure(b, 'failed', NOW + 10 * MIN, 'Greenhouse did not answer in time.', mid);
    expect(b.fails).toBe(2);
    expect(b.dueAt).toBe(NOW + 10 * MIN + 8 * MIN);
    for (let i = 0; i < 40; i++) b = afterFailure(b, 'failed', NOW + DAY, 'Greenhouse answered with an error (500).', mid);
    expect(b.tier).toBe('hot');
    expect(b.why).toBeUndefined();
    expect(b.dueAt).toBe(NOW + 2 * DAY);
  });
  it('closes nothing: the lists of postings stay as they were', () => {
    const was = board({ dueAt: NOW, ...lists });
    const b = afterFailure(was, 'failed', NOW, 'No network.', mid);
    expect(b).toMatchObject(lists);
    // The row given in is not changed either.
    expect(was.fails).toBe(0);
    expect(was.dueAt).toBe(NOW);
    expect(was.error).toBeUndefined();
  });
  it('does not take a time-out for a second "not found"', () => {
    const first = afterFailure(board({ ats: 'lever', id: 'lever:acme' }), 'gone', NOW, 'Lever does not know this board.');
    const b = afterFailure(first, 'failed', NOW + DAY, 'Lever did not answer in time.', mid);
    expect(b.tier).toBe('hot');
    expect(b.goneAt).toBe(NOW);
    expect(b.dueAt).toBe(NOW + DAY + 4 * MIN);
  });
});

describe('first reads and old postings', () => {
  it('calls everything on a first read old news', () => {
    expect(isBacklog({ postedAt: NOW - MIN }, true, NOW)).toBe(true);
    expect(isBacklog({}, true, NOW)).toBe(true);
  });
  it('calls a posting found later old news only when it is dated more than 7 days back', () => {
    expect(isBacklog({ postedAt: NOW - 3 * MIN }, false, NOW)).toBe(false);
    expect(isBacklog({ postedAt: NOW - 6 * DAY }, false, NOW)).toBe(false);
    expect(isBacklog({ postedAt: NOW - 8 * DAY }, false, NOW)).toBe(true);
    expect(isBacklog({}, false, NOW)).toBe(false);
  });
  it('keeps every posting of a followed board at its first read', () => {
    expect(keepAtBaseline({ postedAt: NOW - 400 * DAY }, true, 14, NOW)).toBe(true);
    expect(keepAtBaseline({}, true, 14, NOW)).toBe(true);
  });
  it('keeps only recent, dated postings of any other board at its first read', () => {
    expect(keepAtBaseline({ postedAt: NOW - 13 * DAY }, false, 14, NOW)).toBe(true);
    expect(keepAtBaseline({ postedAt: NOW - 15 * DAY }, false, 14, NOW)).toBe(false);
    expect(keepAtBaseline({ postedAt: NOW - 15 * DAY }, false, 30, NOW)).toBe(true);
    expect(keepAtBaseline({}, false, 14, NOW)).toBe(false);
  });
});

describe('lagStats: minutes from posted to seen', () => {
  type Seen = Pick<Job, 'source' | 'postedAt' | 'postedKind' | 'discoveredAt' | 'backlog'>;
  /** A job the feed saw `min` minutes after it was posted, `ago` minutes before now. */
  const seen = (min: number, ago = 0, p: Partial<Seen> = {}): Seen => ({ source: 'watchlist', postedKind: 'first', discoveredAt: NOW - ago * MIN, postedAt: NOW - ago * MIN - min * MIN, ...p });

  it('gives the median and the slowest tenth', () => {
    expect(lagStats([seen(4), seen(2), seen(9)])).toEqual({ median: 4, p90: 9, n: 3 });
    expect(lagStats([seen(2), seen(4), seen(6), seen(30)])).toEqual({ median: 5, p90: 30, n: 4 });
    expect(lagStats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100].map((m) => seen(m)))).toEqual({ median: 6, p90: 9, n: 10 });
    // Seen at the very time it was posted: that counts, as no delay at all.
    expect(lagStats([seen(0), seen(0), seen(0)])).toEqual({ median: 0, p90: 0, n: 3 });
  });
  it('says nothing under 3 jobs', () => {
    expect(lagStats([])).toBeUndefined();
    expect(lagStats([seen(4), seen(2)])).toBeUndefined();
  });
  it('counts jobs from followed boards and from the public list, with Greenhouse and Lever dates', () => {
    expect(lagStats([seen(3), seen(3, 0, { source: 'board' }), seen(3, 0, { postedKind: 'created' })])?.n).toBe(3);
  });
  it('leaves out jobs whose date or finding time says nothing about speed', () => {
    const good = [seen(3), seen(4), seen(5)];
    const not = [
      seen(600, 0, { backlog: true }), // already open at the first read
      seen(600, 0, { postedKind: 'last' }), // Ashby: last published
      seen(600, 0, { postedKind: 'day' }), // Workable: no time of day
      seen(600, 0, { postedKind: 'feed', source: 'jobright' }),
      seen(600, 0, { postedKind: undefined }),
      seen(600, 0, { source: 'jobright' }),
      seen(600, 0, { source: 'manual' }),
      { source: 'watchlist', postedKind: 'first', discoveredAt: NOW } as Seen, // no date
      seen(-20), // seen before it was posted: a date set by hand
      seen(8 * 24 * 60), // more than a week
    ];
    expect(lagStats([...not, ...good])).toEqual({ median: 4, p90: 5, n: 3 });
  });
  it('looks at the latest n jobs only', () => {
    const old = [seen(90, 5000), seen(90, 5001), seen(90, 5002)];
    const lately = [seen(3, 10), seen(4, 20), seen(5, 30)];
    expect(lagStats([...old, ...lately], 3)).toEqual({ median: 4, p90: 5, n: 3 });
    expect(lagStats([...old, ...lately])?.n).toBe(6);
    expect(lagStats(Array.from({ length: 80 }, (_, i) => seen(3, i)))?.n).toBe(50);
  });
});

describe('the counters of the day', () => {
  it('starts a day with every counter at 0', () => {
    expect(emptyRun(NOW)).toEqual({ at: NOW, tookMs: 0, day: '2026-12-08', fresh: 0, kept: 0, role: 0, place: 0, abroad: 0, large: 0, old: 0, closed: 0, scored: 0 });
  });
  it('keeps the stored counters during the day and starts again on the next', () => {
    const stored = { ...emptyRun(NOW), tookMs: 900, fresh: 12, kept: 3, role: 7, place: 2, closed: 1 };
    expect(runOf(stored, NOW + 2 * HOUR)).toEqual(stored);
    const tomorrow = new Date(2026, 11, 9, 0, 5).getTime();
    expect(runOf(stored, tomorrow)).toEqual(emptyRun(tomorrow));
    expect(runOf(undefined, NOW)).toEqual(emptyRun(NOW));
  });
  it('reads a counter that an older stored shape does not have as 0', () => {
    const older: Partial<FeedRun> = { ...emptyRun(NOW), fresh: 12 };
    delete older.closed;
    delete older.scored;
    expect(runOf(older as FeedRun, NOW + HOUR)).toEqual({ ...emptyRun(NOW), fresh: 12 });
  });
});

describe('addSkip: the postings left out lately', () => {
  const skip = (n: number, p: Partial<FeedSkip> = {}): FeedSkip => ({ at: NOW + n, profileId: 'ada', company: 'Young Co', title: 'Full Stack Engineer', location: 'New York', tag: 'place', why: 'the job is not fully remote, or does not say that it is', url: `https://jobs.example.com/youngco/${n}`, ...p });

  it('puts the newest first', () => {
    const ring = addSkip(addSkip([], skip(1)), skip(2));
    expect(ring.map((s) => s.at)).toEqual([NOW + 2, NOW + 1]);
  });
  it('holds a posting once per profile', () => {
    let ring = addSkip([], skip(1));
    ring = addSkip(ring, skip(2));
    ring = addSkip(ring, skip(1, { at: NOW + 50 }));
    expect(ring.map((s) => s.at)).toEqual([NOW + 50, NOW + 2]);
    // The same posting left out for another profile is another entry.
    ring = addSkip(ring, skip(1, { profileId: 'grace' }));
    expect(ring).toHaveLength(3);
  });
  it('keeps the last 200 and does not change the list it was given', () => {
    let ring: FeedSkip[] = [];
    for (let i = 1; i <= 205; i++) ring = addSkip(ring, skip(i));
    expect(ring).toHaveLength(FEED.skipsKept);
    expect(ring[0].at).toBe(NOW + 205);
    expect(ring[199].at).toBe(NOW + 6);
    const before = [skip(1)];
    addSkip(before, skip(2));
    expect(before).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// What the engine decides about one answer, one board and one posting.
// ---------------------------------------------------------------------------------------------------------------------

describe('retryAfterMs: how long a site asks Sobot to wait', () => {
  it('reads a number of seconds and a date', () => {
    expect(retryAfterMs('120', NOW)).toBe(120_000);
    expect(retryAfterMs(' 2.5 ', NOW)).toBe(2500);
    expect(retryAfterMs(new Date(NOW + 90_000).toUTCString(), NOW)).toBe(Math.floor((NOW + 90_000) / 1000) * 1000 - NOW);
  });
  it('gives nothing for no header, zero, a time that has passed, or anything else', () => {
    for (const h of [undefined, null, '', '0', '-5', 'soon', new Date(NOW - MIN).toUTCString()]) expect(retryAfterMs(h, NOW), String(h)).toBeUndefined();
  });
});

describe('problemShown: which boards in trouble the Companies page lists', () => {
  it('lists a company you follow and a board learned from a link, not one of the public list', () => {
    expect(problemShown({ origin: 'pin', pinned: true })).toBe(true);
    expect(problemShown({ origin: 'learned' })).toBe(true);
    expect(problemShown({ origin: 'directory' })).toBe(false);
    // A list company you follow is yours: its trouble is shown.
    expect(problemShown({ origin: 'directory', pinned: true })).toBe(true);
  });
});

describe('totalAfter: how many postings a board has at least', () => {
  it('believes the number the site says', () => {
    expect(totalAfter(250, 100, 100, 100)).toBe(250);
    expect(totalAfter(0, 0, 0, 100)).toBe(0);
    // More were read than the site said: the count is what was read.
    expect(totalAfter(3, 5, 5, 100)).toBe(5);
    expect(totalAfter(undefined, 7, 7, undefined)).toBe(7);
  });
  it('counts one more after a full page where the site does not say, and no more after a page that is not full', () => {
    expect(totalAfter(undefined, 100, 100, 100)).toBe(101);
    expect(totalAfter(undefined, 37, 37, 100)).toBe(37);
    expect(totalAfter(undefined, 200, 100, 100)).toBe(201);
    expect(totalAfter(undefined, 137, 37, 100)).toBe(137);
    expect(totalAfter(undefined, 0, 0, 100)).toBe(0);
  });
});

describe('readAnswer: an answer and its content', () => {
  const page = '<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>';
  it('reads a list from a 200 that is JSON', () => {
    expect(readAnswer({ status: 200, type: 'application/json; charset=utf-8', text: '{"jobs":[]}' })).toEqual({ outcome: 'ok', body: { jobs: [] } });
    expect(readAnswer({ status: 200, type: 'application/json', text: '[]' })).toEqual({ outcome: 'ok', body: [] });
  });
  it('takes a web page where a list was expected for a check for robots', () => {
    expect(readAnswer({ status: 200, type: 'text/html', text: page })).toEqual({ outcome: 'blocked' });
    // It says JSON and is a page.
    expect(readAnswer({ status: 200, type: 'application/json', text: page })).toEqual({ outcome: 'blocked' });
    expect(readAnswer({ status: 200, type: 'application/json', text: '\n  <html lang="en">' })).toEqual({ outcome: 'blocked' });
    expect(readAnswer({ status: 403, type: 'text/html', challenge: true, text: page })).toEqual({ outcome: 'blocked' });
  });
  it('takes a page that another host sent for a failed read: a network sign-in page must not pause a site for hours', () => {
    expect(readAnswer({ status: 200, type: 'text/html', text: page, moved: true })).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'application/json', text: page, moved: true })).toEqual({ outcome: 'failed' });
    // The site's own refusal stays one, wherever the answer came from.
    expect(readAnswer({ status: 403, type: 'text/html', challenge: true, moved: true })).toEqual({ outcome: 'blocked' });
    expect(readAnswer({ status: 403, type: 'text/html', moved: true })).toEqual({ outcome: 'blocked' });
    // A list that another host of the site sent is a list.
    expect(readAnswer({ status: 200, type: 'application/json', text: '[]', moved: true })).toEqual({ outcome: 'ok', body: [] });
  });
  it('takes JSON that cannot be read, or no text at all, for a failed read and never for an empty board', () => {
    expect(readAnswer({ status: 200, type: 'application/json', text: '{"jobs":[' })).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'application/json', text: '' })).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'application/json' })).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'text/plain', text: '{"jobs":[]}' })).toEqual({ outcome: 'failed' });
  });
  it('gives the text itself for a board that answers in XML, and never takes a web page for a list', () => {
    const rss = '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Acme</title></channel></rss>';
    expect(readAnswer({ status: 200, type: 'application/rss+xml; charset=utf-8', text: rss }, false, true)).toEqual({ outcome: 'ok', body: rss });
    expect(readAnswer({ status: 200, type: 'text/xml', text: '<?xml version="1.0"?><workzag-jobs/>' }, false, true)).toEqual({ outcome: 'ok', body: '<?xml version="1.0"?><workzag-jobs/>' });
    // A server that names the type badly still sent XML.
    expect(readAnswer({ status: 200, type: 'text/plain', text: rss }, false, true)).toEqual({ outcome: 'ok', body: rss });
    expect(readAnswer({ status: 200, type: 'text/html', text: page }, false, true)).toEqual({ outcome: 'blocked' });
    expect(readAnswer({ status: 200, type: 'application/xhtml+xml', text: page }, false, true)).toEqual({ outcome: 'blocked' });
    expect(readAnswer({ status: 200, type: 'text/html', text: page, moved: true }, false, true)).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'text/plain', text: 'hello' }, false, true)).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'application/json', text: '{"jobs":[]}' }, false, true)).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 200, type: 'text/xml' }, false, true)).toEqual({ outcome: 'ok', body: '' });
    expect(readAnswer({ status: 404, type: 'text/html', text: undefined }, false, true)).toEqual({ outcome: 'gone' });
    expect(readAnswer({ status: 304 }, false, true)).toEqual({ outcome: 'same' });
    expect(readAnswer({ status: 403, type: 'text/html', challenge: true }, false, true)).toEqual({ outcome: 'blocked' });
    // Without being told, an XML answer is not a list: the other systems answer in JSON.
    expect(readAnswer({ status: 200, type: 'text/xml', text: rss })).toEqual({ outcome: 'failed' });
  });
  it('passes every other answer on as classify reads it', () => {
    expect(readAnswer({ status: 304 })).toEqual({ outcome: 'same' });
    expect(readAnswer({ status: 404, type: 'application/json', text: '{"status":404}' })).toEqual({ outcome: 'gone' });
    expect(readAnswer({ status: 429 })).toEqual({ outcome: 'throttled' });
    expect(readAnswer({ status: 500 })).toEqual({ outcome: 'failed' });
    expect(readAnswer({ status: 0 })).toEqual({ outcome: 'failed' });
  });
});

describe('what the person is told about a read that did not work', () => {
  it('says what happened in one sentence', () => {
    expect(failText('lever', 'gone', { status: 404 })).toBe('Lever says this board does not exist (404).');
    expect(failText('greenhouse', 'failed', { why: 'timeout' })).toBe('Greenhouse did not answer within 15 seconds.');
    expect(failText('ashby', 'failed', { why: 'network' })).toBe('Ashby could not be reached. Check the internet connection.');
    expect(failText('ashby', 'failed')).toBe('Ashby could not be reached. Check the internet connection.');
    expect(failText('workable', 'failed', { status: 500 })).toBe('Workable answered with an error (500).');
    expect(failText('greenhouse', 'failed', { status: 200, why: 'unreadable' })).toBe("Greenhouse's answer could not be read.");
    expect(failText('greenhouse', 'failed', { status: 200, why: 'moved' })).toBe("The network answered in place of Greenhouse. Check that this computer's internet connection is signed in.");
  });
  it('gives the reason of a pause, or until when it lasts', () => {
    const until = new Date(2026, 11, 8, 14, 30).getTime();
    expect(pausedText('lever', { pausedUntil: until, reason: 'Lever said too many requests (429). Sobot waits until 14:30 and then tries again.' }, NOW)).toBe('Lever said too many requests (429). Sobot waits until 14:30 and then tries again.');
    expect(pausedText('lever', { pausedUntil: until }, NOW)).toBe('Lever is paused until 14:30. Sobot tries again then.');
  });
  it('tells in a notification that a refusal is never worked around', () => {
    const h = hostAfter(undefined, 'greenhouse', 'blocked', NOW, { gapMs: 3000, status: 200 });
    const told = pauseNotice('greenhouse', h, NOW);
    expect(told.title).toBe('Sobot paused Greenhouse');
    expect(told.message).toBe('Greenhouse showed a check for robots instead of its job list. Sobot waits until 20:15 and then tries again. Sobot never tries to get around a refusal or a check for robots. There is nothing you need to do.');
    // A notification shows about 240 characters.
    expect(told.message.length).toBeLessThanOrEqual(240);
    expect(pauseNotice('workable', hostAfter(undefined, 'workable', 'blocked', NOW + 5 * HOUR, { gapMs: 3000, status: 403 }), NOW + 5 * HOUR).message.length).toBeLessThanOrEqual(240);
  });
});

describe('isBaseline: is the next read of a board a first read', () => {
  it('is for a board that was never read', () => {
    expect(isBaseline(board())).toBe(true);
    expect(isBaseline(board({ tier: 'new' }))).toBe(true);
  });
  it('is not for a board whose postings are known, also when it lists none', () => {
    expect(isBaseline(board({ readAt: NOW - DAY, open: 2, ids: ['1', '2'] }))).toBe(false);
    expect(isBaseline(board({ readAt: NOW - DAY, open: 1, ids: [], gone1: ['1'] }))).toBe(false);
    expect(isBaseline(board({ readAt: NOW - DAY, open: 0 }))).toBe(false);
    expect(isBaseline(board({ readAt: NOW - DAY }))).toBe(false);
  });
  it('is for a parked board, and stays so when it was followed or the limit was raised in the meantime: its postings were never kept', () => {
    expect(isBaseline(board({ readAt: NOW - DAY, tier: 'parked', why: 'large', open: 900 }))).toBe(true);
    expect(isBaseline(board({ readAt: NOW - DAY, tier: 'hot', pinned: true, open: 900 }))).toBe(true);
    expect(isBaseline(board({ readAt: NOW - DAY, tier: 'cold', open: 60 }))).toBe(true);
  });
});

describe("settle: a board's group and its time to be read", () => {
  const f = { now: NOW, maxOpen: 50, reposter: false, listOn: true };
  it('reads a followed board every five minutes and a quiet one once a day', () => {
    expect(settle(board({ pinned: true, readAt: NOW - DAY }), f, 'next', mid)).toMatchObject({ tier: 'hot', dueAt: NOW + 2 * MIN });
    expect(settle(board({ origin: 'learned', readAt: NOW - DAY, open: 3, ids: ['1', '2', '3'] }), f, 'next', mid)).toMatchObject({ tier: 'cold', dueAt: NOW + DAY });
    expect(settle(board({ origin: 'learned', readAt: NOW - DAY, open: 3, ids: ['1', '2', '3'], fit: 1 }), f, 'next', mid)).toMatchObject({ tier: 'warm', dueAt: NOW + 15 * MIN });
  });
  it('parks a board with more postings than a startup has, and says why', () => {
    const parked = settle(board({ origin: 'directory', readAt: NOW - DAY, open: 51 }), f, 'next', mid);
    expect(parked).toMatchObject({ tier: 'parked', why: 'large', dueAt: NOW + 14 * DAY });
    // Followed, it is read like any followed board, and the old reason goes.
    const followed = settle({ ...parked, pinned: true }, f, 'next', mid);
    expect(followed.tier).toBe('hot');
    expect('why' in followed).toBe(false);
    // So does it when it shrank.
    expect('why' in settle({ ...parked, open: 12 }, f, 'next', mid)).toBe(false);
  });
  it('never gives a reposter a time unless somebody follows it, read or not', () => {
    const never = settle(board({ origin: 'learned', tier: 'new', dueAt: NOW }), { ...f, reposter: true }, 'next', mid);
    expect(never).toMatchObject({ tier: 'parked', why: 'reposts' });
    expect('dueAt' in never).toBe(false);
    expect('dueAt' in settle(board({ origin: 'learned', tier: 'new', dueAt: NOW }), { ...f, reposter: true }, 'now', mid)).toBe(false);
    expect('dueAt' in settle(board({ origin: 'directory', readAt: NOW - DAY, dueAt: NOW }), { ...f, reposter: true }, 'keep', mid)).toBe(false);
    expect(settle(board({ origin: 'learned', pinned: true, tier: 'new' }), { ...f, reposter: true }, 'now', mid)).toMatchObject({ tier: 'hot', dueAt: NOW });
  });
  it('gives a board from the public list no new time while the list is switched off, unless somebody follows it or the person asked for it', () => {
    const b = board({ origin: 'directory', readAt: NOW - DAY, open: 3, ids: ['1', '2', '3'], dueAt: NOW - MIN });
    const off = { ...f, listOn: false };
    expect('dueAt' in settle(b, off, 'next', mid)).toBe(false);
    expect('dueAt' in settle(b, off, 'keep', mid)).toBe(false);
    expect(settle(b, off, 'next', mid).tier).toBe('cold');
    expect(settle(b, off, 'now', mid).dueAt).toBe(NOW);
    expect(settle({ ...b, pinned: true }, off, 'next', mid).dueAt).toBe(NOW + 2 * MIN);
    expect(settle(b, f, 'next', mid).dueAt).toBe(NOW + DAY);
    // A board Sobot learned from a job link is not part of the list.
    expect(settle({ ...b, origin: 'learned' }, off, 'next', mid).dueAt).toBe(NOW + DAY);
  });
  it('puts a board with postings still to be read first in line', () => {
    expect(settle(board({ pinned: true, readAt: NOW, todo: ['7'] }), f, 'next', mid).dueAt).toBe(1);
    expect(settle(board({ pinned: true, readAt: NOW, todo: ['7'] }), f, 'now', mid).dueAt).toBe(1);
    // But not while its list is switched off.
    expect('dueAt' in settle(board({ origin: 'directory', readAt: NOW, todo: ['7'] }), { ...f, listOn: false }, 'next', mid)).toBe(false);
  });
  it('keeps the time a board has when asked to, and gives one to a board without', () => {
    expect(settle(board({ origin: 'learned', readAt: NOW - DAY, dueAt: NOW + 7 * MIN }), f, 'keep', mid).dueAt).toBe(NOW + 7 * MIN);
    expect(settle(board({ origin: 'learned', readAt: NOW - DAY }), f, 'keep', mid).dueAt).toBe(NOW + DAY);
  });
  it('leaves a board that is off without a time, with its reason', () => {
    for (const why of ['stopped', 'gone'] as const) {
      const off = settle(board({ pinned: true, why, dueAt: NOW }), f, 'now', mid);
      expect(off).toMatchObject({ tier: 'off', why });
      expect('dueAt' in off).toBe(false);
    }
  });
  it('returns a new row', () => {
    const b = board({ pinned: true, readAt: NOW });
    const copy = structuredClone(b);
    expect(settle(b, f, 'next', mid)).not.toBe(b);
    expect(b).toEqual(copy);
  });
});

describe('actOn: the buttons on one board', () => {
  const f = { now: NOW, maxOpen: 50, reposter: false, listOn: true };
  const failing = board({ pinned: true, readAt: NOW - DAY, fails: 3, error: 'Greenhouse answered with an error (500).', dueAt: NOW + HOUR, ids: ['1'], etag: 'W/"a"' });

  it('stop: leaves the board alone', () => {
    const b = actOn(failing, 'stop', f);
    expect(b).toMatchObject({ tier: 'off', why: 'stopped', ids: ['1'] });
    expect('dueAt' in b).toBe(false);
  });
  it('retry: forgets the failures and reads it now', () => {
    const b = actOn(failing, 'retry', f, mid);
    expect(b).toMatchObject({ tier: 'hot', fails: 0, dueAt: NOW, ids: ['1'], etag: 'W/"a"' });
    expect('error' in b).toBe(false);
  });
  it('retry: gives a board the site did not know its two chances again', () => {
    const gone = board({ ats: 'lever', id: 'lever:acme', origin: 'learned', tier: 'off', why: 'gone', goneAt: NOW - 3 * DAY, error: 'Lever says this board does not exist (404).' });
    const b = actOn(gone, 'retry', f, mid);
    expect(b).toMatchObject({ tier: 'new', dueAt: NOW, fails: 0 });
    for (const k of ['why', 'goneAt', 'error']) expect(k in b, k).toBe(false);
    expect(actOn({ ...gone, pinned: true }, 'retry', f, mid).tier).toBe('hot');
    // "Start" on such a board is the same request.
    expect(actOn(gone, 'start', f, mid)).toEqual(b);
  });
  it('never asks Workable a second time for a board it does not know', () => {
    const gone = board({ ats: 'workable', id: 'workable:acme-bikes', token: 'acme-bikes', tier: 'off', why: 'gone', goneAt: NOW - DAY });
    for (const action of ['retry', 'start', 'reset'] as const) {
      expect(() => actOn(gone, action, f), action).toThrow("Workable blocks an address that asks for boards that do not exist. Open the company's job page, copy its address and follow it again.");
    }
    expect(WORKABLE_GONE).toMatch(/^Workable blocks/);
    // Stopping it asks nothing.
    expect(actOn(gone, 'stop', f).why).toBe('stopped');
    // A Workable board that only failed is read again.
    expect(actOn(board({ ats: 'workable', id: 'workable:acme-bikes', token: 'acme-bikes', pinned: true, fails: 2, error: 'x' }), 'retry', f, mid)).toMatchObject({ tier: 'hot', fails: 0, dueAt: NOW });
  });
  it('start: reads a stopped board again', () => {
    const stopped = actOn(failing, 'stop', f);
    const b = actOn(stopped, 'start', f, mid);
    expect(b).toMatchObject({ tier: 'hot', dueAt: NOW, fails: 3 });
    expect('why' in b).toBe(false);
  });
  it('a stopped board stays stopped until "start"', () => {
    const stopped = actOn(failing, 'stop', f);
    for (const action of ['retry', 'reset'] as const) {
      const b = actOn(stopped, action, f, mid);
      expect(b, action).toMatchObject({ tier: 'off', why: 'stopped' });
      expect('dueAt' in b, action).toBe(false);
    }
  });
  it('reset: forgets what was seen, so the next read is a first read', () => {
    const seen = board({ origin: 'learned', tier: 'warm', readAt: NOW - DAY, okAt: NOW - HOUR, etag: 'W/"a"', ids: ['1', '2'], gone1: ['3'], todo: ['2'], todoBase: false, open: 2, fit: 1, matchAt: NOW - DAY, fails: 1, error: 'x' });
    const b = actOn(seen, 'reset', f, mid);
    expect(b).toMatchObject({ tier: 'new', dueAt: NOW, ids: [], gone1: [], todo: [], fails: 0, matchAt: NOW - DAY });
    for (const k of ['readAt', 'etag', 'todoBase', 'open', 'fit', 'error']) expect(k in b, k).toBe(false);
    expect(isBaseline(b)).toBe(true);
    expect(actOn({ ...seen, pinned: true }, 'reset', f, mid).tier).toBe('hot');
  });
  it('reads a board from the public list once when the person asks, also while the list is off', () => {
    const b = board({ origin: 'directory', tier: 'new', fails: 2, error: 'x' });
    expect(actOn(b, 'retry', { ...f, listOn: false }, mid).dueAt).toBe(NOW);
  });
});

describe('following a company and no longer following it', () => {
  const f = { now: NOW, maxOpen: 50, reposter: false, listOn: true };
  const w = { ats: 'lever' as const, token: 'YoungCo', name: 'YoungCo' };

  it('makes the board of a newly followed company: hot and due now', () => {
    expect(pinRow(undefined, w, NOW)).toEqual({ id: 'lever:youngco', ats: 'lever', token: 'YoungCo', name: 'YoungCo', origin: 'pin', pinned: true, tier: 'hot', dueAt: NOW, ids: [], gone1: [], todo: [], fails: 0 });
    expect(pinRow(undefined, { ...w, eu: true, domain: 'young.example.com', name: 'Young Co' }, NOW)).toMatchObject({ eu: true, domain: 'young.example.com', name: 'Young Co' });
  });
  it('marks a board Sobot already reads, keeps what it saw, and reads it now unless it was due sooner', () => {
    const cold = board({ id: 'lever:youngco', ats: 'lever', token: 'YoungCo', name: 'YoungCo', origin: 'learned', tier: 'cold', readAt: NOW - DAY, okAt: NOW - HOUR, dueAt: NOW + 20 * HOUR, ids: ['1'] });
    expect(pinRow(cold, { ...w, name: 'Young Co', domain: 'young.example.com' }, NOW)).toEqual({ ...cold, pinned: true, tier: 'hot', dueAt: NOW, name: 'Young Co', domain: 'young.example.com' });
    expect(pinRow({ ...cold, dueAt: 1 }, w, NOW).dueAt).toBe(1);
    expect(pinRow({ ...cold, origin: 'directory', dueAt: undefined }, w, NOW).dueAt).toBe(NOW);
    // The name the list gave stays.
    expect(pinRow({ ...cold, name: 'Young Company' }, { ...w, name: 'Young Co' }, NOW).name).toBe('Young Company');
  });
  it('clears "stopped" and "too large" when the person follows the board, but leaves a board that is gone off', () => {
    const stopped = pinRow(board({ origin: 'pin', tier: 'off', why: 'stopped' }), { ats: 'greenhouse', token: 'acme' }, NOW);
    expect(stopped).toMatchObject({ pinned: true, tier: 'hot', dueAt: NOW });
    expect('why' in stopped).toBe(false);
    const large = pinRow(board({ origin: 'directory', tier: 'parked', why: 'large', readAt: NOW - DAY, open: 900, dueAt: NOW + 9 * DAY }), { ats: 'greenhouse', token: 'acme' }, NOW);
    expect(large).toMatchObject({ pinned: true, tier: 'hot', dueAt: NOW });
    expect('why' in large).toBe(false);
    // Its postings were never kept, so its next read is a first read.
    expect(isBaseline(large)).toBe(true);
    const gone = pinRow(board({ origin: 'learned', tier: 'off', why: 'gone', goneAt: NOW - 2 * DAY }), { ats: 'greenhouse', token: 'acme' }, NOW);
    expect(gone).toMatchObject({ pinned: true, tier: 'off', why: 'gone' });
    expect('dueAt' in gone).toBe(false);
  });
  it('does not move the time of a board that is already followed', () => {
    const hot = board({ pinned: true, tier: 'hot', readAt: NOW - DAY, okAt: NOW - MIN, dueAt: NOW + 4 * MIN });
    expect(pinRow(hot, { ats: 'greenhouse', token: 'acme' }, NOW)).toEqual(hot);
    // A followed board the person stopped is asked for again by following it again.
    expect(pinRow({ ...hot, tier: 'off', why: 'stopped', dueAt: undefined }, { ats: 'greenhouse', token: 'acme' }, NOW)).toMatchObject({ tier: 'hot', dueAt: NOW });
  });
  it('does not read a board sooner than its site allows', () => {
    const read = board({ ats: 'workable', id: 'workable:acme-bikes', token: 'acme-bikes', origin: 'learned', tier: 'cold', readAt: NOW - DAY, okAt: NOW - 5 * MIN, dueAt: NOW + 20 * HOUR });
    expect(pinRow(read, { ats: 'workable', token: 'acme-bikes' }, NOW).dueAt).toBe(NOW + 25 * MIN);
    expect(pinRow({ ...read, okAt: NOW - HOUR }, { ats: 'workable', token: 'acme-bikes' }, NOW).dueAt).toBe(NOW);
  });
  it("switches a board off that only existed because it was followed, and keeps what it saw", () => {
    const b = unpinRow(board({ pinned: true, readAt: NOW - DAY, ids: ['1'], dueAt: NOW + MIN }), f);
    expect(b).toMatchObject({ tier: 'off', why: 'stopped', ids: ['1'] });
    expect('pinned' in b).toBe(false);
    expect('dueAt' in b).toBe(false);
    expect(unpinRow(board({ pinned: true, tier: 'off', why: 'gone' }), f).why).toBe('gone');
  });
  it('gives any other board back to the group its own postings put it in', () => {
    const learned = unpinRow(board({ origin: 'learned', pinned: true, readAt: NOW - DAY, open: 3, ids: ['1', '2', '3'], dueAt: NOW + 2 * MIN }), f, mid);
    expect(learned).toMatchObject({ tier: 'cold', dueAt: NOW + 2 * MIN });
    expect('pinned' in learned).toBe(false);
    expect(unpinRow(board({ origin: 'directory', pinned: true, readAt: NOW - DAY, open: 900, dueAt: NOW + 2 * MIN }), f, mid)).toMatchObject({ tier: 'parked', why: 'large' });
    // While the public list is off, a board from it that nobody follows any more is not read.
    expect('dueAt' in unpinRow(board({ origin: 'directory', pinned: true, readAt: NOW - DAY, open: 3, dueAt: NOW + 2 * MIN }), { ...f, listOn: false }, mid)).toBe(false);
    // The person had stopped it: it stays stopped.
    expect(unpinRow(board({ origin: 'learned', pinned: true, tier: 'off', why: 'stopped' }), f, mid)).toMatchObject({ tier: 'off', why: 'stopped' });
  });
});

describe('learnRow: a board seen in a job link', () => {
  const ref = { ats: 'lever' as const, token: 'YoungCo' };
  it('starts as a never-read board that is due now', () => {
    expect(learnRow(undefined, ref, {}, NOW)).toEqual({ id: 'lever:youngco', ats: 'lever', token: 'YoungCo', name: 'YoungCo', origin: 'learned', tier: 'new', dueAt: NOW, ids: [], gone1: [], todo: [], fails: 0 });
    expect(learnRow(undefined, { ...ref, eu: true }, { name: ' Young Co ', domain: 'young.example.com', info: { size: '11-50', founded: 2023, funding: '' } }, NOW)).toMatchObject({ name: 'Young Co', eu: true, domain: 'young.example.com', info: { size: '11-50', founded: 2023 } });
    expect(isBaseline(learnRow(undefined, ref, {}, NOW)!)).toBe(true);
  });
  it('only fills what a known board lacks', () => {
    const known = board({ id: 'lever:youngco', ats: 'lever', token: 'YoungCo', name: 'YoungCo', origin: 'directory', tier: 'cold', readAt: NOW - DAY, dueAt: NOW + HOUR, info: { size: '11-50' } });
    expect(learnRow(known, ref, { name: 'Young Co', domain: 'young.example.com', info: { size: '51-200', founded: 2023 } }, NOW)).toEqual({ ...known, name: 'Young Co', domain: 'young.example.com', info: { size: '11-50', founded: 2023 } });
    // Its name, once known, and its schedule stay.
    const named = { ...known, name: 'Young Company', domain: 'young.example.com' };
    expect(learnRow(named, ref, { name: 'Young Co', domain: 'other.example.com', info: { size: '51-200' } }, NOW)).toBeUndefined();
    expect(learnRow(known, ref, {}, NOW)).toBeUndefined();
  });
  it('never changes a board the person stopped', () => {
    expect(learnRow(board({ tier: 'off', why: 'stopped' }), { ats: 'greenhouse', token: 'acme' }, { name: 'Acme', domain: 'acme.example.com' }, NOW)).toBeUndefined();
  });
});

describe('sift: who a newly seen posting is for', () => {
  const rules = { target: 'fullstack' as const, titleInclude: '', titleExclude: 'intern', country: '', feedMaxAgeDays: 14 };
  const ada = { profileId: 'default', followed: false, rules };
  const grace = { profileId: 'p2', followed: true, rules: { ...rules, target: 'ai' as const } };
  const p = (over: Partial<Posting> = {}): Posting => ({ id: '1', title: 'Senior Full Stack Engineer', url: 'https://jobs.lever.co/acme/1', location: 'Remote - United States', remote: true, description: 'Build the product with a team of six.', postedAt: NOW - HOUR, ...over });

  it('keeps a posting for the profiles it fits', () => {
    expect(sift(p(), 'Acme', [ada], false, NOW)).toEqual({ keep: [ada], skips: [] });
    expect(sift(p(), 'Acme', [ada, grace], false, NOW)).toEqual({ keep: [ada], skips: [] });
    expect(sift(p({ title: 'AI Engineer' }), 'Acme', [ada, grace], false, NOW).keep).toEqual([grace]);
  });
  it('leaves out another kind of role without calling it a near miss', () => {
    expect(sift(p({ title: 'Account Executive' }), 'Acme', [ada, grace], false, NOW)).toEqual({ keep: [], left: 'role', skips: [] });
    expect(sift(p({ title: 'Full Stack Engineer Intern' }), 'Acme', [ada], false, NOW)).toEqual({ keep: [], left: 'role', skips: [] });
  });
  it('lists a posting with the right title and the wrong place as a near miss', () => {
    const onsite = p({ location: 'New York, NY', remote: false });
    expect(sift(onsite, 'Acme', [ada], false, NOW)).toEqual({
      keep: [],
      left: 'place',
      skips: [{ at: NOW, profileId: 'default', company: 'Acme', title: 'Senior Full Stack Engineer', location: 'New York, NY', tag: 'Not remote', why: 'the job is not fully remote, or does not say that it is', url: 'https://jobs.lever.co/acme/1' }],
    });
    // The text can say it too.
    expect(sift(p({ description: 'This is a hybrid role: three days a week in the office.' }), 'Acme', [ada], false, NOW).left).toBe('place');
  });
  it('counts a posting nobody keeps once, under the reason that came closest', () => {
    // Wrong role for Grace, wrong place for Ada.
    const r = sift(p({ location: 'New York, NY', remote: false }), 'Acme', [grace, ada], false, NOW);
    expect(r.left).toBe('place');
    expect(r.skips.map((k) => k.profileId)).toEqual(['default']);
    // The other way round gives the same count.
    expect(sift(p({ location: 'New York, NY', remote: false }), 'Acme', [ada, grace], false, NOW).left).toBe('place');
    // Kept by anybody: not counted as left out.
    const mixed = sift(p({ title: 'Full Stack AI Engineer' }), 'Acme', [ada, grace], false, NOW);
    expect(mixed.keep).toEqual([ada, grace]);
    expect('left' in mixed).toBe(false);
    expect('left' in sift(p(), 'Acme', [grace, ada], false, NOW)).toBe(false);
  });
  it('on a first read keeps only recent postings, unless the profile follows the board', () => {
    const old = p({ postedAt: NOW - 30 * DAY });
    expect(sift(old, 'Acme', [ada], true, NOW)).toEqual({ keep: [], left: 'old', skips: [] });
    expect(sift(old, 'Acme', [{ ...ada, followed: true }], true, NOW).keep).toHaveLength(1);
    expect(sift(p({ postedAt: undefined }), 'Acme', [ada], true, NOW).left).toBe('old');
    expect(sift(p({ postedAt: NOW - 13 * DAY }), 'Acme', [ada], true, NOW).keep).toHaveLength(1);
    // After the first read the age is not asked.
    expect(sift(old, 'Acme', [ada], false, NOW).keep).toHaveLength(1);
    // Each profile has its own limit.
    expect(sift(old, 'Acme', [{ ...ada, rules: { ...rules, feedMaxAgeDays: 60 } }], true, NOW).keep).toHaveLength(1);
  });
  it('on a first read does not show years of old on-site postings as near misses', () => {
    const r = sift(p({ postedAt: NOW - 400 * DAY, location: 'New York, NY', remote: false }), 'Acme', [ada], true, NOW);
    expect(r).toEqual({ keep: [], left: 'old', skips: [] });
    // A recent one is a near miss.
    expect(sift(p({ location: 'New York, NY', remote: false }), 'Acme', [ada], true, NOW).skips).toHaveLength(1);
  });
  it('takes a first look at a posting whose text is not known yet', () => {
    const listed = p({ description: undefined, remote: undefined, location: 'United States' });
    // Nothing says it is on site: it gets its own read.
    expect(sift(listed, 'Acme', [ada], false, NOW, false).keep).toEqual([ada]);
    // With the text, the same posting would be left out for not saying it is remote.
    expect(sift(listed, 'Acme', [ada], false, NOW).left).toBe('place');
    const hybrid = sift({ ...listed, location: 'Hybrid - New York' }, 'Acme', [ada], false, NOW, false);
    expect(hybrid).toMatchObject({ keep: [], left: 'place' });
    expect(hybrid.skips).toEqual([{ at: NOW, profileId: 'default', company: 'Acme', title: 'Senior Full Stack Engineer', location: 'Hybrid - New York', tag: 'Not remote', why: 'its place says the job is on site or hybrid', url: 'https://jobs.lever.co/acme/1' }]);
    expect(sift({ ...listed, title: 'Account Executive' }, 'Acme', [ada], false, NOW, false)).toEqual({ keep: [], left: 'role', skips: [] });
    // The age is checked before any posting is read on its own.
    expect(sift({ ...listed, postedAt: NOW - 30 * DAY }, 'Acme', [ada], true, NOW, false)).toEqual({ keep: [], left: 'old', skips: [] });
  });
  it('keeps nothing when nobody is concerned', () => {
    expect(sift(p(), 'Acme', [], false, NOW)).toEqual({ keep: [], skips: [] });
  });
});

describe('pickTodo: which postings get their own read', () => {
  it('takes the newest first, one without a date last, and at most 40', () => {
    const posts = [{ id: 'a', postedAt: NOW - DAY }, { id: 'b' }, { id: 'c', postedAt: NOW }, { id: 'd', postedAt: NOW - HOUR }];
    expect(pickTodo(posts)).toEqual({ ids: ['c', 'd', 'a', 'b'], dropped: 0 });
    expect(pickTodo(posts, 2)).toEqual({ ids: ['c', 'd'], dropped: 2 });
    const many = Array.from({ length: 45 }, (_, i) => ({ id: String(i), postedAt: NOW - i * MIN }));
    const picked = pickTodo(many);
    expect(picked.ids).toHaveLength(40);
    expect(picked.ids[0]).toBe('0');
    expect(picked.dropped).toBe(5);
    expect(FEED.todoMax).toBe(40);
    expect(pickTodo([])).toEqual({ ids: [], dropped: 0 });
    expect(pickTodo([{ id: 'a' }, { id: 'a' }])).toEqual({ ids: ['a'], dropped: 0 });
  });
});

describe("postingKeys: the keys a board's posting is saved under", () => {
  it('names board and id first, then the id alone', () => {
    expect(postingKeys({ ats: 'greenhouse', token: 'Acme' }, { id: '77', applyUrl: 'https://job-boards.greenhouse.io/Acme/jobs/77' })).toEqual(['greenhouse:acme:77', 'greenhouse:?:77']);
    expect(postingKeys({ ats: 'lever', token: 'YoungCo' }, { id: 'ab-12', applyUrl: 'https://jobs.lever.co/YoungCo/ab-12/apply' })).toEqual(['lever:youngco:ab-12', 'lever:?:ab-12']);
    expect(postingKeys({ ats: 'ashby', token: 'Young Co' }, { id: 'u1', applyUrl: 'https://jobs.ashbyhq.com/Young%20Co/u1/application' })).toEqual(['ashby:young co:u1', 'ashby:?:u1']);
    expect(postingKeys({ ats: 'lever', token: 'acme' }, { id: 'ab-12' })).toEqual(['lever:acme:ab-12', 'lever:?:ab-12']);
  });
  it("keeps the board's own key for a Greenhouse posting whose form is on the company's site", () => {
    expect(postingKeys({ ats: 'greenhouse', token: 'acme' }, { id: '77', applyUrl: 'https://acme.example.com/careers?gh_jid=77' })).toEqual(['greenhouse:acme:77', 'greenhouse:?:77']);
    // The address of a page is never a key: two postings can share one page.
    expect(postingKeys({ ats: 'greenhouse', token: 'acme' }, { id: '77', applyUrl: 'https://acme.example.com/careers/open-roles' })).toEqual(['greenhouse:acme:77', 'greenhouse:?:77']);
  });
  it('adds the name a posting was saved under by an older version', () => {
    expect(postingKeys({ ats: 'workable', token: 'acme-bikes' }, { id: 'A1B2C3D4E5', applyUrl: 'https://apply.workable.com/acme-bikes/j/A1B2C3D4E5/apply/' })).toEqual(['workable:acme-bikes:A1B2C3D4E5', 'workable:?:A1B2C3D4E5', 'workable:j:A1B2C3D4E5']);
  });
});

describe('what a posting that was taken down, or a board that is gone, does to a job', () => {
  it('stamps every job and moves only the ones nobody acted on', () => {
    expect(closePatch({ status: 'new' }, NOW)).toEqual({ closedAt: NOW, status: 'skipped', autoClosed: true });
    expect(closePatch({ status: 'queued' }, NOW)).toEqual({ closedAt: NOW, status: 'skipped', autoClosed: true });
    for (const status of ['applying', 'needs_review', 'applied', 'skipped', 'failed', 'interview', 'rejected', 'offer'] as const) expect(closePatch({ status }, NOW), status).toEqual({ closedAt: NOW });
    expect(closePatch({ status: 'new', closedAt: NOW - DAY }, NOW)).toBeUndefined();
  });
  it('brings a job back when its posting is listed again, but only one the feed itself had skipped', () => {
    expect(reopenPatch({ status: 'skipped', closedAt: NOW - DAY, autoClosed: true })).toEqual({ closedAt: undefined, autoClosed: false, status: 'new' });
    // The person skipped it: it stays skipped.
    expect(reopenPatch({ status: 'skipped', closedAt: NOW - DAY })).toEqual({ closedAt: undefined, autoClosed: false });
    expect(reopenPatch({ status: 'applied', closedAt: NOW - DAY })).toEqual({ closedAt: undefined, autoClosed: false });
    expect(reopenPatch({ status: 'applied', closedAt: NOW - DAY, autoClosed: true })).toEqual({ closedAt: undefined, autoClosed: false });
    expect(reopenPatch({ status: 'new' })).toBeUndefined();
  });
  it('sets the unsent jobs of a board aside with it, and never a job that a job site brought', () => {
    expect(shelvePatch({ source: 'watchlist', status: 'new' })).toEqual({ status: 'skipped', autoClosed: true });
    expect(shelvePatch({ source: 'board', status: 'queued' })).toEqual({ status: 'skipped', autoClosed: true });
    expect(shelvePatch({ source: 'jobright', status: 'new' })).toBeUndefined();
    expect(shelvePatch({ source: 'manual', status: 'queued' })).toBeUndefined();
    for (const status of ['applying', 'needs_review', 'applied', 'skipped', 'failed', 'interview', 'rejected', 'offer'] as const) expect(shelvePatch({ source: 'board', status }), status).toBeUndefined();
  });
  it('brings them back when the board answers again and still lists them', () => {
    const shelved = { source: 'board' as const, status: 'skipped' as const, autoClosed: true };
    expect(unshelvePatch(shelved, true, NOW)).toEqual({ status: 'new', autoClosed: false });
    // No longer listed: it was taken down while the board was away.
    expect(unshelvePatch(shelved, false, NOW)).toEqual({ closedAt: NOW });
    // Not one of them: skipped by the person, taken down before, from a job site, or acted on since.
    expect(unshelvePatch({ source: 'board', status: 'skipped' }, true, NOW)).toBeUndefined();
    expect(unshelvePatch({ ...shelved, closedAt: NOW - DAY }, true, NOW)).toBeUndefined();
    expect(unshelvePatch({ ...shelved, source: 'jobright' }, true, NOW)).toBeUndefined();
    expect(unshelvePatch({ ...shelved, status: 'applied' }, true, NOW)).toBeUndefined();
  });
});

describe('daySummary: one line about a finished day', () => {
  const day = (over: Partial<FeedRun>): FeedRun => ({ ...emptyRun(new Date(2026, 11, 8, 23, 59).getTime()), ...over });
  it('sums the day up', () => {
    expect(daySummary(day({ fresh: 14, kept: 3, closed: 2 }))).toBe('Job boards on Dec 8: 14 new postings, 3 kept, 2 closed.');
    expect(daySummary(day({ fresh: 1 }))).toBe('Job boards on Dec 8: 1 new posting, 0 kept, 0 closed.');
    expect(daySummary({ day: '2027-01-01', fresh: 0, kept: 0, closed: 4 })).toBe('Job boards on Jan 1: 0 new postings, 0 kept, 4 closed.');
  });
  it('says nothing about a day on which nothing happened', () => {
    expect(daySummary(day({}))).toBeUndefined();
    expect(daySummary(day({ role: 40, old: 9, scored: 2 }))).toBeUndefined();
  });
});

describe('between the feed and the apply queue', () => {
  it('maps an apply link to its site by host', () => {
    expect(siteOf('https://job-boards.greenhouse.io/acme/jobs/77')).toBe('greenhouse');
    expect(siteOf('https://boards.greenhouse.io/embed/job_app?for=acme&token=77')).toBe('greenhouse');
    expect(siteOf('https://jobs.eu.lever.co/acme/ab-12/apply')).toBe('lever');
    expect(siteOf('https://jobs.ashbyhq.com/acme/ab-12/application')).toBe('ashby');
    expect(siteOf('https://apply.workable.com/acme/j/AB12/apply/')).toBe('workable');
    expect(siteOf('https://acme.example.com/careers?gh_jid=77')).toBeUndefined();
    expect(siteOf('https://notgreenhouse.io/x')).toBeUndefined();
    expect(siteOf(undefined)).toBeUndefined();
    expect(siteOf('not a link')).toBeUndefined();
  });

  it('holds a lane back only while a form is open on its own site', () => {
    expect(formOnSite('greenhouse', 'https://job-boards.greenhouse.io/acme/jobs/77')).toBe(true);
    expect(formOnSite('lever', 'https://job-boards.greenhouse.io/acme/jobs/77')).toBe(false);
    expect(formOnSite('greenhouse', undefined)).toBe(false);
  });

  it('finds the board and posting a job is saved under', () => {
    expect(postingOfJob({ id: 'greenhouse:acme:77' })).toEqual({ board: 'greenhouse:acme', posting: '77' });
    expect(postingOfJob({ id: 'p2~lever:Acme:ab-12' })).toEqual({ board: 'lever:acme', posting: 'ab-12' });
    // A Jobright row: its id names no board, one of its other keys does.
    expect(postingOfJob({ id: 'jobright:acme|engineer', keys: ['url:jobright.ai/x', 'greenhouse:?:77', 'greenhouse:acme:77'] })).toEqual({ board: 'greenhouse:acme', posting: '77' });
    expect(postingOfJob({ id: 'greenhouse:?:77' })).toBeUndefined();
    expect(postingOfJob({ id: 'workable:j:AB12' })).toBeUndefined();
    expect(postingOfJob({ id: 'url:acme.example.com/careers' })).toBeUndefined();
    expect(postingOfJob({ id: 'bamboohr:acme:1' })).toBeUndefined();
    expect(postingOfJob({ id: 'workday:acme.wd5/careers:Engineer_R1' })).toEqual({ board: 'workday:acme.wd5/careers', posting: 'Engineer_R1' });
  });

  it('says whether a fresh read still lists the posting', () => {
    const read = board({ okAt: NOW - 10 * MIN, readAt: NOW - DAY, dueAt: NOW + MIN, ids: ['77', '78'], open: 2 });
    expect(listing(read, '77', NOW)).toBe('listed');
    // Missing from the last read once: not listed now, and the feed closes it at the next read unless it comes back.
    expect(listing({ ...read, ids: ['78'], gone1: ['77'] }, '77', NOW)).toBe('unlisted');
    // Never listed in two reads or more: the feed will never close it.
    expect(listing(read, '79', NOW)).toBe('absent');
    // Read only once: one read may lose a posting, so it waits for the next one.
    expect(listing({ ...read, readAt: read.okAt }, '79', NOW)).toBe('unlisted');
    // Ids compare without case (Lever and Ashby ids).
    expect(listing({ ...read, ids: ['AB-12'] }, 'ab-12', NOW)).toBe('listed');
  });

  it('asks for a read when the last good one is older than half an hour', () => {
    const old = board({ okAt: NOW - 31 * MIN, readAt: NOW - DAY, dueAt: NOW + MIN, ids: ['78'], open: 1 });
    expect(listing(old, '77', NOW)).toBe('stale');
    expect(listing(old, '78', NOW)).toBe('stale');
    // A board Sobot does not read now (the public list is off) is not read for this either.
    expect(listing({ ...old, dueAt: undefined }, '77', NOW)).toBe('unknown');
  });

  it('does not know for a board never read, off, parked or without ids', () => {
    expect(listing(undefined, '77', NOW)).toBe('unknown');
    expect(listing(board({ tier: 'new', dueAt: NOW }), '77', NOW)).toBe('unknown');
    const fresh = { okAt: NOW - MIN, readAt: NOW - DAY, dueAt: NOW + MIN };
    expect(listing(board({ ...fresh, tier: 'parked', why: 'large', open: 900 }), '77', NOW)).toBe('unknown');
    expect(listing(board({ ...fresh, tier: 'off', why: 'gone', ids: ['78'], open: 1 }), '77', NOW)).toBe('unknown');
    expect(listing(board({ ...fresh, tier: 'hot', open: 3, ids: [] }), '77', NOW)).toBe('unknown');
  });

  it('decides what the queue does with a job before its form opens', () => {
    const j = { company: 'Acme' };
    const go = { paused: false, listing: 'listed' as const, readDone: false };
    expect(gateJob(j, go)).toEqual({ do: 'open' });
    expect(gateJob({ ...j, closedAt: NOW }, { ...go, twin: { id: 'x' }, paused: true })).toEqual({ do: 'skip', note: 'The company took this posting down' });
    expect(gateJob(j, { ...go, twin: { id: 'x' } })).toEqual({ do: 'back', note: 'Not applied: Acme already has your application for this job under another posting.' });
    expect(gateJob(j, { ...go, paused: true, listing: 'stale' })).toEqual({ do: 'wait', why: 'paused' });
    // The ledger: a press on record means no second form, whoever queued the job; a closed posting still comes first.
    expect(gateJob(j, { ...go, sent: 'Submit was already pressed for this job on Dec 1, 2026', twin: { id: 'x' } })).toMatchObject({ do: 'review', note: expect.stringMatching(/^Submit was already pressed.*does not apply twice/) });
    expect(gateJob({ ...j, closedAt: NOW }, { ...go, sent: 'x' })).toMatchObject({ do: 'skip' });
    // One job per company: only a job autopilot queued goes back; the person's own choice opens.
    expect(gateJob({ ...j, queuedBy: 'auto' }, { ...go, firm: 'Acme got an application on Dec 1, 2026' })).toEqual({ do: 'back', note: 'Not applied: Acme got an application on Dec 1, 2026.' });
    expect(gateJob(j, { ...go, firm: 'Acme got an application on Dec 1, 2026' })).toEqual({ do: 'open' });
    expect(gateJob(j, { ...go, listing: 'unlisted' })).toEqual({ do: 'wait', why: 'unlisted' });
    expect(gateJob(j, { ...go, listing: 'unlisted', readDone: true })).toEqual({ do: 'wait', why: 'unlisted' });
    expect(gateJob(j, { ...go, listing: 'absent', readDone: true })).toEqual({ do: 'skip', note: "The company's job board does not list this posting any more", close: true });
    expect(gateJob(j, { ...go, listing: 'stale' })).toEqual({ do: 'read' });
    // The read did not work (or did not happen): not knowing is no reason to stop applying.
    expect(gateJob(j, { ...go, listing: 'stale', readDone: true })).toEqual({ do: 'open' });
    expect(gateJob(j, { ...go, listing: 'unknown' })).toEqual({ do: 'open' });
  });

  it('says why applying waits when every job left waits', () => {
    const at = new Date(2026, 11, 8, 14, 30).getTime();
    expect(waitNote([], 0, true, NOW)).toBeUndefined();
    expect(waitNote([{ ats: 'greenhouse', until: at }], 0, true, NOW)).toBe("Applying waits: Greenhouse refused Sobot's requests and is paused until 14:30. Nothing was used up. Autopilot starts applying again at its next check.");
    expect(waitNote([{ ats: 'greenhouse', until: at }, { ats: 'greenhouse', until: at }], 1, false, NOW)).toBe(
      "Applying waits: Greenhouse refused Sobot's requests and is paused until 14:30; the company no longer lists the job that is queued. Nothing was used up. Press Start applying later to try again.",
    );
    expect(waitNote([], 3, true, NOW)).toContain('the companies no longer list the 3 jobs that are queued');
  });
});

describe('diffPartial: a board known by its newest postings only', () => {
  it('takes what it has not seen for new, and nothing for closed', () => {
    expect(diffPartial({ ids: [], gone1: [] }, ['3', '2', '1'])).toEqual({ fresh: ['3', '2', '1'], back: [], closed: [], ids: ['3', '2', '1'], gone1: [], changed: true });
    // "1" fell off the first page: it is still known, and not missing.
    expect(diffPartial({ ids: ['3', '2', '1'], gone1: [] }, ['4', '3', '2'])).toEqual({ fresh: ['4'], back: [], closed: [], ids: ['4', '3', '2', '1'], gone1: [], changed: true });
    expect(diffPartial({ ids: ['4', '3', '2', '1'], gone1: [] }, ['4', '3', '2'])).toMatchObject({ fresh: [], closed: [], gone1: [], changed: false });
  });
  it('does not take a posting for new that a whole read had already seen missing once', () => {
    const d = diffPartial({ ids: ['3', '2'], gone1: ['1'] }, ['3', '2', '1']);
    expect(d.fresh).toEqual([]);
    expect(d.ids).toEqual(['3', '2', '1']);
    expect(d.gone1).toEqual([]);
  });
  it('lists an id once and forgets the oldest ids beyond the limit, never one that is listed', () => {
    expect(diffPartial({ ids: ['2', '1'], gone1: [] }, ['3', '3', '2']).ids).toEqual(['3', '2', '1']);
    expect(diffPartial({ ids: ['3', '2', '1'], gone1: [] }, ['5', '4'], 3).ids).toEqual(['5', '4', '3']);
    expect(diffPartial({ ids: ['1'], gone1: [] }, ['5', '4', '3', '2'], 3).ids).toEqual(['5', '4', '3', '2']);
  });
});

describe('a refusal in the site\'s own words', () => {
  it('is about that one board where the system is known to answer so, and never when it is a check for robots', () => {
    const denied = { status: 403, type: 'application/json;charset=ISO-8859-1' };
    expect(readAnswer(denied, true).outcome).toBe('gone');
    expect(readAnswer(denied).outcome).toBe('blocked');
    expect(readAnswer({ status: 401, type: 'application/json' }, true).outcome).toBe('gone');
    expect(readAnswer({ ...denied, challenge: true }, true).outcome).toBe('blocked');
    expect(readAnswer({ status: 403, type: 'text/html' }, true).outcome).toBe('blocked');
    expect(readAnswer({ status: 429, type: 'application/json' }, true).outcome).toBe('throttled');
  });
});
