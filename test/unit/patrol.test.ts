import { describe, expect, it } from 'vitest';
import { PATROL, inHours, patrolAddress, patrolAfter, patrolBegin, patrolDue, patrolLine, patrolList, patrolPick, patrolResume, visitDone, visitOutcome, type PatrolState, type Visit } from '../../src/shared/patrol';
import { READERS, READER_IDS } from '../../src/shared/readers';

const MIN = 60_000, HOUR = 60 * MIN;
// The computer's own clock decides the hours, so the times here are built in local time.
const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const NOON = at(12);

describe('a saved search', () => {
  it('takes a search on the site, with or without "https://", and drops the part after #', () => {
    expect(patrolAddress('builtin', ' https://builtin.com/jobs/remote?search=engineer#top ')).toEqual({ url: 'https://builtin.com/jobs/remote?search=engineer' });
    expect(patrolAddress('builtin', 'builtin.com/jobs/remote')).toEqual({ url: 'https://builtin.com/jobs/remote' });
    expect(patrolAddress('linkedin', 'https://www.linkedin.com/jobs/search/?keywords=engineer&f_TPR=r86400')).toEqual({ url: 'https://www.linkedin.com/jobs/search/?keywords=engineer&f_TPR=r86400' });
  });
  it('says in plain words what is wrong with anything else', () => {
    expect(patrolAddress('builtin', '').error).toBe('Paste the address of a search first.');
    expect(patrolAddress('builtin', 'my search').error).toMatch(/is not a web address\. Open your search on Built In/);
    expect(patrolAddress('builtin', 'https://www.indeed.com/jobs?q=engineer').error).toBe('That is not a page Sobot reads on Built In: the address must start with builtin.com/ or www.builtin.com/.');
    expect(patrolAddress('builtin', 'http://builtin.com/jobs').error).toMatch(/not a page Sobot reads/);
    expect(patrolAddress('builtin', `https://builtin.com/jobs?x=${'a'.repeat(700)}`).error).toMatch(/too long/);
    // LinkedIn: only its job pages, and never the sign-in page.
    expect(patrolAddress('linkedin', 'https://www.linkedin.com/feed/').error).toBe('That is not a page Sobot reads on LinkedIn: the address must start with www.linkedin.com/jobs/.');
    expect(patrolAddress('glassdoor', 'https://www.glassdoor.com/profile/login_input.htm').error).toBe('That is the sign-in page of Glassdoor, not a search.');
  });
  it('reads a box of addresses: each good one once, five at most, and every mistake named', () => {
    const got = patrolList('builtin', 'https://builtin.com/jobs/remote\n\nhttps://builtin.com/jobs/remote\r\nhttps://example.com/jobs\nhttps://builtin.com/jobs/hybrid');
    expect(got.urls).toEqual(['https://builtin.com/jobs/remote', 'https://builtin.com/jobs/hybrid']);
    expect(got.errors).toHaveLength(1);
    const many = patrolList('builtin', Array.from({ length: 8 }, (_, i) => `https://builtin.com/jobs/s${i}`).join('\n'));
    expect(many.urls).toHaveLength(PATROL.urlsMax);
    expect(many.errors).toEqual(['Sobot opens at most 5 searches per site, so only the first 5 are kept.']);
    expect(patrolList('builtin', '  \n ')).toEqual({ urls: [], errors: [] });
  });
});

describe('when a page may be opened', () => {
  it('only in the daytime', () => {
    expect(inHours(at(6, 59))).toBe(false);
    expect(inHours(at(7))).toBe(true);
    expect(inHours(at(22, 59))).toBe(true);
    expect(inHours(at(23))).toBe(false);
    expect(inHours(at(3))).toBe(false);
  });
  it('not before its turn, not while stopped, not past the day\'s limit', () => {
    expect(patrolDue('builtin', {}, NOON)).toBe(true);
    expect(patrolDue('builtin', { nextAt: NOON + 1 }, NOON)).toBe(false);
    expect(patrolDue('builtin', { nextAt: NOON - 1 }, NOON)).toBe(true);
    expect(patrolDue('builtin', { nextAt: NOON - 1, pausedUntil: NOON + HOUR }, NOON)).toBe(false);
    expect(patrolDue('builtin', { pausedUntil: NOON - 1 }, NOON)).toBe(true);
    expect(patrolDue('builtin', { day: '2026-12-09', today: READERS.builtin.patrol.perDay }, NOON)).toBe(false);
    expect(patrolDue('builtin', { day: '2026-12-09', today: READERS.builtin.patrol.perDay - 1 }, NOON)).toBe(true);
    // Yesterday's count is yesterday's.
    expect(patrolDue('builtin', { day: '2026-12-08', today: 999 }, NOON)).toBe(true);
  });
  it('keeps every site to a pace, and LinkedIn to the slowest: once an hour at most and the fewest pages a day', () => {
    for (const id of READER_IDS) {
      expect(READERS[id].patrol.everyMs).toBeGreaterThanOrEqual(20 * MIN);
      expect(READERS[id].patrol.perDay).toBeLessThanOrEqual(40);
      if (id !== 'linkedin') {
        expect(READERS.linkedin.patrol.everyMs).toBeGreaterThan(READERS[id].patrol.everyMs);
        expect(READERS.linkedin.patrol.perDay).toBeLessThan(READERS[id].patrol.perDay);
      }
    }
    expect(READERS.linkedin.patrol.everyMs).toBeGreaterThanOrEqual(HOUR);
    expect(READERS.linkedin.patrolWarning).toMatch(/may limit or close the account/);
  });
  it('opens one page: the site that has waited longest, and its searches in turn', () => {
    const urls = ['https://builtin.com/jobs/a', 'https://builtin.com/jobs/b'];
    expect(patrolPick([], NOON)).toBeUndefined();
    expect(patrolPick([{ id: 'builtin', st: {}, urls: [] }], NOON)).toBeUndefined();
    expect(patrolPick([{ id: 'builtin', st: { nextAt: NOON + MIN }, urls }], NOON)).toBeUndefined();
    expect(patrolPick([{ id: 'builtin', st: {}, urls }], NOON)).toEqual({ id: 'builtin', url: urls[0] });
    expect(patrolPick([{ id: 'builtin', st: { turn: 1 }, urls }], NOON)).toEqual({ id: 'builtin', url: urls[1] });
    expect(
      patrolPick(
        [
          { id: 'builtin', st: { nextAt: NOON - MIN }, urls },
          { id: 'hiringcafe', st: { nextAt: NOON - 10 * MIN }, urls: ['https://hiring.cafe/?q=x'] },
          { id: 'indeed', st: { nextAt: NOON - 30 * MIN, pausedUntil: NOON + HOUR }, urls: ['https://www.indeed.com/jobs?q=x'] },
        ],
        NOON,
      ),
    ).toEqual({ id: 'hiringcafe', url: 'https://hiring.cafe/?q=x' });
  });
  it('writes the next turn and the day\'s count before the page is opened', () => {
    const a = patrolBegin('builtin', {}, 2, NOON);
    expect(a).toEqual({ at: NOON, nextAt: NOON + 20 * MIN, turn: 1, day: '2026-12-09', today: 1 });
    const b = patrolBegin('builtin', a, 2, NOON + 20 * MIN);
    expect(b).toMatchObject({ turn: 0, today: 2, nextAt: NOON + 40 * MIN });
    expect(patrolBegin('builtin', { day: '2026-12-08', today: 40, turn: 4 }, 1, NOON)).toMatchObject({ turn: 0, today: 1 });
    expect(patrolBegin('linkedin', {}, 1, NOON).nextAt).toBe(NOON + HOUR);
  });
});

describe('what a visit came to', () => {
  const v = (over: Partial<Visit> = {}): Visit => ({ id: 'builtin', tabId: 7, url: 'https://builtin.com/jobs/remote', at: NOON, cards: 0, looked: false, ...over });
  it('a wall is a wall, whatever else the page showed', () => {
    expect(visitOutcome(v({ wall: 'check', cards: 3, looked: true }), true, 'https://builtin.com/jobs/remote')).toBe('check');
    expect(visitOutcome(v({ wall: 'sign-in', looked: true }), true, 'https://builtin.com/jobs/remote')).toBe('sign-in');
  });
  it('cards are the list', () => {
    expect(visitOutcome(v({ cards: 12, looked: true }), true, 'https://builtin.com/jobs/remote')).toBe('ok');
    expect(visitOutcome(v({ cards: 12, looked: true }), false, undefined)).toBe('ok');
  });
  it('a tab sent to another site, or to a part of the site the reader is not for, met a sign-in wall', () => {
    expect(visitOutcome(v(), true, 'https://accounts.example.com/login?next=builtin')).toBe('sign-in');
    expect(visitOutcome({ id: 'linkedin', cards: 0, looked: false }, true, 'https://www.linkedin.com/uas/login?session_redirect=x')).toBe('sign-in');
  });
  it('a page of the site without a list is unknown; a page that said nothing did not load; a closed tab is nobody\'s fault', () => {
    expect(visitOutcome(v({ looked: true }), true, 'https://builtin.com/jobs/remote')).toBe('unknown');
    expect(visitOutcome(v(), true, 'https://builtin.com/jobs/remote')).toBe('silent');
    expect(visitOutcome(v(), true, 'chrome-error://chromewebdata/')).toBe('silent');
    expect(visitOutcome(v(), true, undefined)).toBe('silent');
    expect(visitOutcome(v({ looked: true }), false, undefined)).toBe('closed');
  });
  it('ends at a wall at once, a little after the first cards, and in any case when the page\'s time is up', () => {
    expect(visitDone(v(), NOON + 10_000)).toBe(false);
    expect(visitDone(v({ looked: true }), NOON + 10_000)).toBe(false);
    expect(visitDone(v({ wall: 'check' }), NOON + 100)).toBe(true);
    expect(visitDone(v({ cards: 5 }), NOON + 3000, NOON + 1000)).toBe(false);
    expect(visitDone(v({ cards: 5 }), NOON + 1000 + PATROL.lingerMs, NOON + 1000)).toBe(true);
    expect(visitDone(v(), NOON + PATROL.waitMs)).toBe(true);
  });
});

describe('after a visit', () => {
  const before: PatrolState = { at: NOON, nextAt: NOON + 20 * MIN, day: '2026-12-09', today: 3, turn: 1 };
  it('a list clears what was wrong', () => {
    const { st, tell } = patrolAfter('builtin', { ...before, fails: 2, error: 'old', pausedUntil: NOON - 1 }, 'ok', NOON + 5000);
    expect(tell).toBe(false);
    expect(st).toEqual({ ...before, okAt: NOON + 5000, fails: 0 });
  });
  it.each([
    ['check', /^Built In showed a check for robots when Sobot opened your search\. Sobot never answers such a check\. Sobot will not open Built In by itself until 12:00 tomorrow; you can still look at it yourself\. "Try again" lifts this sooner\.$/],
    ['sign-in', /^Built In asked to sign in when Sobot opened your search\. Sign in to Built In in this browser first\. Sobot will not open Built In by itself until 12:00 tomorrow/],
    ['unknown', /^Built In showed a page without a list of jobs Sobot can read\. Check the address you saved\. Sobot will not open Built In by itself until 12:00 tomorrow/],
  ] as const)('anything but the list (%s) stops the site for a day and is told once', (outcome, words) => {
    const { st, tell } = patrolAfter('builtin', before, outcome, NOON);
    expect(tell).toBe(true);
    expect(st.pausedUntil).toBe(NOON + 24 * HOUR);
    expect(st.error).toMatch(words);
    // Stopped: neither due now nor at its old next turn.
    expect(patrolDue('builtin', st, NOON + 23 * HOUR)).toBe(false);
    expect(patrolDue('builtin', st, NOON + 24 * HOUR + 1)).toBe(true);
  });
  it('a page that did not load is tried again at the next turn, and stops the site only the third time in a row', () => {
    const one = patrolAfter('builtin', before, 'silent', NOON);
    expect(one).toEqual({ st: { ...before, fails: 1, error: 'The last page of Built In did not load. Sobot tries again at its next turn.' }, tell: false });
    const two = patrolAfter('builtin', one.st, 'silent', NOON);
    expect(two.st.fails).toBe(2);
    expect(two.st.pausedUntil).toBeUndefined();
    const three = patrolAfter('builtin', two.st, 'silent', NOON);
    expect(three.tell).toBe(true);
    expect(three.st.pausedUntil).toBe(NOON + 24 * HOUR);
    expect(three.st.error).toMatch(/^Built In did not load 3 times in a row\./);
  });
  it('a tab somebody closed changes nothing', () => {
    expect(patrolAfter('builtin', before, 'closed', NOON)).toEqual({ st: before, tell: false });
  });
  it('"Try again" ends the stop and keeps the day\'s count', () => {
    const stopped = patrolAfter('builtin', before, 'check', NOON).st;
    const again = patrolResume(stopped, NOON + HOUR);
    expect(again).toEqual({ ...before, fails: 0, nextAt: NOON + HOUR });
    expect(patrolDue('builtin', again, NOON + HOUR)).toBe(true);
    expect(patrolDue('builtin', { ...again, today: 40 }, NOON + HOUR)).toBe(false);
  });
});

describe('the line beside the patrol\'s switch', () => {
  it('says what to do first, what on would mean, and how it goes', () => {
    expect(patrolLine('builtin', false, 0, {}, NOON)).toBe('Save the address of a search on Built In first. Then Sobot can open it by itself: one page every 20 min between 7:00 and 23:00, at most 40 a day.');
    expect(patrolLine('builtin', false, 1, {}, NOON)).toBe('Off. When on, Sobot opens your search in a background tab: one page every 20 min between 7:00 and 23:00, at most 40 a day.');
    expect(patrolLine('linkedin', false, 3, {}, NOON)).toBe('Off. When on, Sobot opens your 3 searches in turn in a background tab: one page every 1 h between 7:00 and 23:00, at most 10 a day.');
    expect(patrolLine('builtin', true, 1, {}, NOON)).toBe('On, one page every 20 min between 7:00 and 23:00, at most 40 a day. No page opened yet.');
    expect(patrolLine('builtin', true, 1, { okAt: at(11, 40) }, NOON)).toBe('On, one page every 20 min between 7:00 and 23:00, at most 40 a day. Last list read at 11:40.');
  });
  it('says why it is not opening anything', () => {
    const stopped = patrolAfter('builtin', {}, 'check', NOON).st;
    expect(patrolLine('builtin', true, 1, stopped, NOON + HOUR)).toBe(stopped.error);
    expect(patrolLine('builtin', true, 1, { day: '2026-12-09', today: 40 }, NOON)).toBe('Done for today: 40 pages opened. It goes on tomorrow.');
    expect(patrolLine('builtin', true, 1, {}, at(2))).toBe('On, one page every 20 min between 7:00 and 23:00, at most 40 a day. No page opened yet. Sobot opens no pages between 23:00 and 7:00.');
    expect(patrolLine('builtin', true, 1, { fails: 1, error: 'The last page of Built In did not load. Sobot tries again at its next turn.' }, NOON)).toMatch(/^The last page of Built In did not load\. Sobot tries again at its next turn\. On, one page/);
  });
});
