import { describe, expect, it } from 'vitest';
import { mustResift, rulesKey, seenFits, seenId, seenPlan, seenRow } from '../../src/shared/feed';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Posting, Seen } from '../../src/shared/types';

const now = Date.UTC(2026, 11, 9, 12);
const HOUR = 3_600_000;
const board = { id: 'greenhouse:acme', name: 'Acme' };
const posting = (id: string, over: Partial<Posting> = {}): Posting => ({ id, title: 'Full Stack Engineer', url: `https://job-boards.greenhouse.io/acme/jobs/${id}`, location: 'Remote, United States', postedAt: now - HOUR, postedKind: 'first', ...over });
const row = (id: string, base = false, over: Partial<Posting> = {}) => seenRow(board, posting(id, over), now, base);
const ids = (rows: Seen[]) => rows.map((r) => r.id.split(':')[2]).sort();

describe('the light record of a posting', () => {
  it('holds what the board said, under the board and posting id', () => {
    expect(row('7')).toEqual({ id: 'greenhouse:acme:7', board: 'greenhouse:acme', company: 'Acme', title: 'Full Stack Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/7', location: 'Remote, United States', postedAt: now - HOUR, postedKind: 'first', seenAt: now, at: now - HOUR });
    expect(seenId('ashby:a:b', 'x')).toBe('ashby:a:b:x');
  });

  it('orders by the employer\'s date, else by when it was seen; an undated posting that was already open goes last', () => {
    expect(row('1', false, { postedAt: undefined }).at).toBe(now);
    expect(row('1', true, { postedAt: undefined })).toMatchObject({ at: 0, base: true });
    // A date in the future is a site's mistake: it must not pin the posting to the top for ever.
    expect(row('1', false, { postedAt: now + 9 * HOUR }).at).toBe(now);
  });
});

describe('what is written after a board was read', () => {
  it('adds a row for every listed posting it does not have, and leaves the others as they are', () => {
    const have = [{ ...row('1'), seenAt: now - 5 * HOUR }];
    const out = seenPlan(have, [row('1'), row('2'), row('2')], [], false, now);
    expect(ids(out)).toEqual(['2']);
    // The same read done twice writes nothing the second time.
    expect(seenPlan([...have, ...out], [row('1'), row('2')], [], false, now)).toEqual([]);
  });

  it('dates the postings that were taken down, once, and opens one that is listed again', () => {
    const have = [row('1'), row('2'), { ...row('3'), closedAt: now - HOUR }];
    const out = seenPlan(have, [row('1'), row('3')], ['greenhouse:acme:2', 'greenhouse:acme:9'], false, now);
    expect(out).toHaveLength(2);
    expect(out.find((r) => r.id.endsWith(':2'))?.closedAt).toBe(now);
    expect(out.find((r) => r.id.endsWith(':3'))).not.toHaveProperty('closedAt');
    // Already closed: its date stays.
    expect(seenPlan([{ ...row('2'), closedAt: now - HOUR }], [], ['greenhouse:acme:2'], false, now)).toEqual([]);
    // Listed in this very read: not closed, whatever the list of closures says.
    expect(seenPlan([row('1')], [row('1')], ['greenhouse:acme:1'], false, now)).toEqual([]);
  });

  it('for a board that keeps no list of its own, closes what is not listed any more and knows new from old by its rows', () => {
    // First time: everything was already open.
    const first = seenPlan([], [row('1', true), row('2', true)], [], true, now);
    expect(first.every((r) => r.base)).toBe(true);
    // Later: 2 is gone, 3 is new. The reader cannot tell, so it says "already open" for all; the rows know better.
    const later = seenPlan(first, [row('1', true), row('3', true, { postedAt: undefined })], [], true, now + HOUR);
    expect(ids(later)).toEqual(['2', '3']);
    expect(later.find((r) => r.id.endsWith(':2'))?.closedAt).toBe(now + HOUR);
    const three = later.find((r) => r.id.endsWith(':3'));
    expect(three?.base).toBeUndefined();
    expect(three?.at).toBe(now + HOUR);
  });

  it('closes every row of a board that is gone', () => {
    expect(seenPlan([row('1'), { ...row('2'), closedAt: 5 }], [], [], true, now).map((r) => [r.id, r.closedAt])).toEqual([['greenhouse:acme:1', now]]);
  });
});

describe('checking stored postings again after the filters change', () => {
  const me = { profileId: 'default', rules: { ...DEFAULT_SETTINGS, target: 'fullstack' as const } };

  it('gives one key for the same filters and another when any of them changes', () => {
    const key = rulesKey([me], 50);
    expect(key).toBe(rulesKey([{ ...me, rules: { ...me.rules } }], 50));
    expect(rulesKey([me], 60)).not.toBe(key);
    expect(rulesKey([{ ...me, rules: { ...me.rules, target: 'ai' } }], 50)).not.toBe(key);
    expect(rulesKey([{ ...me, rules: { ...me.rules, titleInclude: 'platform' } }], 50)).not.toBe(key);
    expect(rulesKey([{ ...me, rules: { ...me.rules, country: 'Canada' } }], 50)).not.toBe(key);
    expect(rulesKey([me, { profileId: 'p2', rules: me.rules }], 50)).not.toBe(key);
    // The order of profiles does not matter; a setting that is no filter does not either.
    const two = [me, { profileId: 'p2', rules: { ...me.rules, titleInclude: 'platform' } }];
    expect(rulesKey([two[1], me], 50)).toBe(rulesKey(two, 50));
    expect(rulesKey([{ ...me, rules: { ...me.rules, minScore: 1 } as never }], 50)).toBe(key);
  });

  it('checks a board again only when it was checked before under other filters', () => {
    expect(mustResift({ sifted: 'a' }, 'b', false)).toBe(true);
    expect(mustResift({ sifted: 'a' }, 'a', false)).toBe(false);
    // A board from before the stamp existed is taken as checked: an upgrade must not re-read every board in full.
    expect(mustResift({}, 'b', false)).toBe(false);
    // A first read checks everything anyway.
    expect(mustResift({ sifted: 'a' }, 'b', true)).toBe(false);
  });

  it('judges a stored posting by title and place alone', () => {
    const rules = [me.rules];
    expect(seenFits({ title: 'Senior Full Stack Engineer', location: 'Remote, United States' }, rules)).toBe(true);
    expect(seenFits({ title: 'Account Executive', location: 'Remote' }, rules)).toBe(false);
    expect(seenFits({ title: 'Full Stack Engineer', remote: false }, rules)).toBe(false);
  });
});
