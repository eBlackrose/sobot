import { describe, expect, it } from 'vitest';
import { FEED, planLane } from '../../src/shared/feed';
import { NUDGE, addSource, boardNames, namedBoards, nudgeRow, sightAsk, sightKey, takeNudge, withNames } from '../../src/shared/sightings';
import type { Board } from '../../src/shared/types';

const MIN = 60_000, HOUR = 60 * MIN;
const NOW = new Date(2026, 11, 9, 14, 15).getTime();

const board = (p: Partial<Board> = {}): Board => ({ id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme', origin: 'directory', tier: 'cold', dueAt: NOW + 20 * HOUR, okAt: NOW - 4 * HOUR, ids: [], gone1: [], todo: [], fails: 0, ...p });

describe('boardNames: the keys a company is found under', () => {
  it('reduces the company name and the board name, and gives each key once', () => {
    expect(boardNames({ ats: 'greenhouse', token: 'acme', name: 'Acme, Inc.' })).toEqual(['acme']);
    expect(boardNames({ ats: 'lever', token: 'bright-labs', name: 'Bright Labs' })).toEqual(['brightlabs']);
    expect(boardNames({ ats: 'ashby', token: 'acmehq', name: 'The Acme Company' })).toEqual(['acme', 'acmehq']);
  });
  it('takes the company part of a Workday address', () => {
    expect(boardNames({ ats: 'workday', token: 'acme.wd1/careers', name: 'acme.wd1/careers' })).toEqual(['acmewd1careers', 'acme']);
    expect(boardNames({ ats: 'workday', token: 'acme.wd1/careers', name: 'Acme Robotics' })).toEqual(['acmerobotics', 'acme']);
  });
  it('leaves out a key too short to mean one company', () => {
    expect(boardNames({ ats: 'greenhouse', token: 'x', name: 'X' })).toEqual([]);
    expect(boardNames({ ats: 'greenhouse', token: 'hp', name: 'HP Inc' })).toEqual([]);
  });
  it('stores the keys with the board, and leaves a board that has them alone', () => {
    const b = withNames(board({ name: 'Acme Robotics' }));
    expect(b.names).toEqual(['acmerobotics', 'acme']);
    expect(withNames(b)).toBe(b);
    expect(withNames({ ...b, name: 'Acme' }).names).toEqual(['acme']);
  });
});

describe('sightAsk: what a job card points at', () => {
  it('finds the board in the apply link, before the link to the card itself', () => {
    const got = sightAsk({ company: 'Acme', title: 'Engineer', url: 'https://jobsite.example/jobs/1', applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/77' });
    expect(got.board).toEqual({ id: 'greenhouse:acme', url: 'https://job-boards.greenhouse.io/acme/jobs/77' });
    expect(got.name).toBe('acme');
  });
  it('gives only the company key for a card that links to the job site', () => {
    expect(sightAsk({ company: 'Bright Labs, Inc.', title: 'Engineer', url: 'https://jobsite.example/jobs/2' })).toEqual({ name: 'brightlabs' });
  });
  it('never takes a reposter for the company, and gives no key for a name too short to tell', () => {
    expect(sightAsk({ company: 'Jobgether', title: 'Engineer', applyUrl: 'https://jobs.lever.co/jobgether/abc-1' }).board).toBeUndefined();
    expect(sightAsk({ company: 'X', title: 'Engineer' })).toEqual({});
  });
  it('tells cards apart by the site id, else by company and title', () => {
    expect(sightKey({ key: 'j1', company: 'Acme', title: 'Engineer' })).toBe('j1');
    expect(sightKey({ company: 'Acme', title: 'Sr. Engineer' })).toBe(sightKey({ company: 'ACME', title: 'Sr Engineer' }));
    expect(sightKey({ company: 'Acme', title: 'Engineer' })).not.toBe(sightKey({ company: 'Acme', title: 'Designer' }));
  });
  it('ignores a name that fits more boards than can be told apart', () => {
    expect(namedBoards(['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
    expect(namedBoards(['a', 'b', 'c', 'd'])).toEqual([]);
    expect(NUDGE.maxBoards).toBe(3);
  });
});

describe('nudgeRow: a board moved ahead of its turn', () => {
  it('moves a cold board to now and remembers when', () => {
    const got = nudgeRow(board(), NOW);
    expect(got?.nudge).toBe(NOW);
    expect(got?.nudgedAt).toBe(NOW);
    // Its own turn stays where it was: the early read is an extra one.
    expect(got?.dueAt).toBe(NOW + 20 * HOUR);
  });
  it('moves a never-read board too: its first read would otherwise wait behind thousands of others', () => {
    expect(nudgeRow(board({ tier: 'new', dueAt: NOW - HOUR, okAt: undefined }), NOW)?.nudge).toBe(NOW);
  });
  it('waits after a read that was just made, and as long as the site asks for one board', () => {
    expect(nudgeRow(board({ okAt: NOW - 3 * MIN }), NOW)?.nudge).toBe(NOW + 7 * MIN);
    const workable = board({ id: 'workable:acme', ats: 'workable', okAt: NOW - 10 * MIN });
    expect(nudgeRow(workable, NOW)?.nudge).toBe(NOW - 10 * MIN + FEED.minEvery.workable);
  });
  it('leaves alone a board that is not read at all', () => {
    expect(nudgeRow(board({ tier: 'off', why: 'stopped', dueAt: undefined }), NOW)).toBeUndefined();
    // From the public list while the list is switched off, or a reposter: no time to be read.
    expect(nudgeRow(board({ dueAt: undefined }), NOW)).toBeUndefined();
  });
  it('leaves a hot board alone: its turn comes every few minutes', () => {
    expect(nudgeRow(board({ tier: 'hot', pinned: true, dueAt: NOW + 4 * MIN }), NOW)).toBeUndefined();
  });
  it('moves one board once however many cards name it, and again only after half an hour', () => {
    const once = nudgeRow(board(), NOW)!;
    expect(nudgeRow(once, NOW + MIN)).toBeUndefined();
    const read = takeNudge(once, NOW + MIN)!;
    expect(nudgeRow(read, NOW + 10 * MIN)).toBeUndefined();
    expect(nudgeRow({ ...read, okAt: NOW + MIN }, NOW + 31 * MIN)?.nudge).toBe(NOW + 31 * MIN);
  });
});

describe('takeNudge: the early read comes up', () => {
  it('makes the board due now and ends the waiting', () => {
    const got = takeNudge(nudgeRow(board(), NOW)!, NOW + MIN)!;
    expect(got.dueAt).toBe(NOW + MIN);
    expect('nudge' in got).toBe(false);
    expect(got.nudgedAt).toBe(NOW);
  });
  it('only ends the waiting when the board was read in the meantime or is not read any more', () => {
    const waiting = nudgeRow(board(), NOW)!;
    const readSince = takeNudge({ ...waiting, okAt: NOW + MIN }, NOW + 2 * MIN)!;
    expect(readSince.dueAt).toBe(NOW + 20 * HOUR);
    expect('nudge' in readSince).toBe(false);
    const off = takeNudge({ ...waiting, tier: 'off', dueAt: undefined }, NOW + MIN)!;
    expect(off.dueAt).toBeUndefined();
    expect('nudge' in off).toBe(false);
  });
  it('never moves a time that has already come, and does nothing for a board that is not waiting', () => {
    expect(takeNudge({ ...nudgeRow(board(), NOW)!, dueAt: 1 }, NOW + MIN)!.dueAt).toBe(1);
    expect(takeNudge(board(), NOW)).toBeUndefined();
  });
});

describe('planLane with boards a job site named', () => {
  const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
  const full = (nudged: number) => ({ hot: many('h', 50), warm: many('w', 50), slow: many('s', 50), fresh: many('n', 50), nudged: many('e', nudged) });
  const mix = (xs: string[]) => ['h', 'e', 'w', 's', 'n'].map((p) => xs.filter((x) => x.startsWith(p)).length);

  it('gives them a fifth of the round at most, and shares the rest as before', () => {
    expect(mix(planLane(20, full(60)))).toEqual([10, 4, 4, 0, 2]);
    expect(mix(planLane(13, full(60)))).toEqual([6, 3, 3, 0, 1]);
    // Two of them: only two slots go, the rest of the round is what it was.
    expect(mix(planLane(20, full(2)))).toEqual([11, 2, 5, 0, 2]);
    expect(mix(planLane(20, full(0)))).toEqual([12, 0, 6, 0, 2]);
  });
  it('reads them after the hot boards and before everything else', () => {
    expect(planLane(5, { hot: ['h1', 'h2'], warm: ['w1'], slow: ['s1'], fresh: [], nudged: ['e1'] })).toEqual(['h1', 'h2', 'e1', 'w1', 's1']);
  });
  it('keeps a single slot for the hot boards, and reads a named board once when its own turn is also due', () => {
    expect(planLane(1, full(5))).toEqual(['h1']);
    expect(planLane(1, { hot: [], warm: [], slow: [], fresh: [], nudged: ['e1'] })).toEqual(['e1']);
    const b = { id: 'greenhouse:acme' };
    expect(planLane(10, { hot: [], warm: [{ ...b }], slow: [], fresh: [], nudged: [{ ...b }] })).toHaveLength(1);
  });
  it('gives them what is left when nothing else is due', () => {
    expect(planLane(10, { hot: [], warm: [], slow: [], fresh: [], nudged: many('e', 30) })).toHaveLength(10);
  });
});

describe('addSource: what a job site brought', () => {
  it('adds to today and to the total, and starts today again on a new day', () => {
    const a = addSource(undefined, { cards: 5, learned: 1, nudged: 2 }, NOW);
    expect(a).toMatchObject({ at: NOW, today: { cards: 5, learned: 1, nudged: 2 }, all: { cards: 5, learned: 1, nudged: 2 } });
    const b = addSource(a, { cards: 1, learned: 0, nudged: 1 }, NOW + HOUR);
    expect(b.today).toEqual({ cards: 6, learned: 1, nudged: 3, kept: 0 });
    const c = addSource(b, { cards: 2, learned: 0, nudged: 0 }, NOW + 24 * HOUR);
    expect(c.today).toEqual({ cards: 2, learned: 0, nudged: 0, kept: 0 });
    expect(c.all).toEqual({ cards: 8, learned: 1, nudged: 3, kept: 0 });
    expect(addSource(c, { cards: 1, learned: 0, nudged: 0, kept: 1 }, NOW + 25 * HOUR).all.kept).toBe(1);
  });
});

describe('addSource: how late a source is', () => {
  const NOW = new Date(2026, 11, 9, 12, 0).getTime();
  const H = 3_600_000;
  it('adds up the dated cards and their ages, today and in all, and keeps a source without dates as it was', () => {
    const plain = addSource(undefined, { cards: 2, learned: 0, nudged: 0 }, NOW);
    expect(plain.all).toEqual({ cards: 2, learned: 0, nudged: 0, kept: 0 });
    const a = addSource(plain, { cards: 3, learned: 0, nudged: 1, dated: 2, lateMs: 5 * H }, NOW);
    expect(a.today).toEqual({ cards: 5, learned: 0, nudged: 1, kept: 0, dated: 2, lateMs: 5 * H });
    const b = addSource(a, { cards: 1, learned: 0, nudged: 0, dated: 1, lateMs: H }, NOW + 24 * H);
    expect(b.today).toEqual({ cards: 1, learned: 0, nudged: 0, kept: 0, dated: 1, lateMs: H });
    expect(b.all).toEqual({ cards: 6, learned: 0, nudged: 1, kept: 0, dated: 3, lateMs: 6 * H });
  });
});
