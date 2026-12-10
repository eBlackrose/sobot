import { describe, expect, it } from 'vitest';
import { ageText, boardLine, boardOfJob, closedLine, foundLine, skipGroups, hostLine, hostPaused, keptLine, lagLine, lateText, namedLine, newestAt, ownDate, paceLine, postedLine, sentence, sourceRows, span, tallyText, tierLine, type BoardRow } from '../../src/shared/feedText';
import type { HostState, Job, Tier } from '../../src/shared/types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Tuesday 8 December 2026, 14:00 on this computer's clock. */
const NOW = new Date(2026, 11, 8, 14, 0).getTime();

type Dated = Pick<Job, 'source' | 'postedAt' | 'postedKind' | 'discoveredAt' | 'backlog'>;
const job = (over: Partial<Dated> = {}): Dated => ({ source: 'board', discoveredAt: NOW - 3 * HOUR, ...over });

describe('lengths of time', () => {
  it('says minutes, hours and days in words, one of each without an s', () => {
    expect(span(20_000)).toBe('less than a minute');
    expect(span(MIN)).toBe('1 minute');
    expect(span(59 * MIN)).toBe('59 minutes');
    expect(span(HOUR)).toBe('1 hour');
    expect(span(3 * HOUR + 10 * MIN)).toBe('3 hours');
    expect(span(23 * HOUR + 50 * MIN)).toBe('1 day');
    expect(span(114 * DAY)).toBe('114 days');
  });
  it('never says a time in the future', () => {
    expect(span(-5 * MIN)).toBe('less than a minute');
  });
});

describe('when a job was posted', () => {
  it('says "Posted" for the date an employer gave', () => {
    expect(postedLine(job({ postedAt: NOW - 3 * HOUR, postedKind: 'first' }), NOW)).toBe('Posted 3 hours ago');
    expect(postedLine(job({ postedAt: NOW - 2 * MIN, postedKind: 'created' }), NOW)).toBe('Posted 2 minutes ago');
  });
  it('says "Listed … on Jobright" for a job site\'s date, which is not the day the employer posted', () => {
    expect(postedLine(job({ source: 'jobright', postedAt: NOW - 3 * HOUR, postedKind: 'feed' }), NOW)).toBe('Listed 3 hours ago on Jobright');
  });
  it('says "Published" for Ashby, whose date moves when a posting is published again', () => {
    expect(postedLine(job({ postedAt: NOW - 3 * HOUR, postedKind: 'last' }), NOW)).toBe('Published 3 hours ago');
  });
  it('counts days, not hours, for a date without a time of day', () => {
    const on = Date.UTC(2026, 11, 8);
    expect(postedLine(job({ postedAt: on, postedKind: 'day' }), on + 15 * HOUR)).toBe('Posted today');
    expect(postedLine(job({ postedAt: on, postedKind: 'day' }), on + 27 * HOUR)).toBe('Posted yesterday');
    expect(postedLine(job({ postedAt: on, postedKind: 'day' }), on + 3 * DAY + HOUR)).toBe('Posted 3 days ago');
  });
  it('says nothing without a date', () => {
    expect(postedLine(job(), NOW)).toBe('');
  });
  it('reads rows saved before dates had a kind: a board\'s date is the employer\'s, Jobright\'s is not', () => {
    expect(postedLine(job({ source: 'watchlist', postedAt: NOW - 2 * DAY }), NOW)).toBe('Posted 2 days ago');
    expect(postedLine(job({ source: 'jobright', postedAt: NOW - 2 * DAY }), NOW)).toBe('Listed 2 days ago on Jobright');
    expect(ownDate(job({ source: 'manual', postedAt: NOW - DAY }))).toBe(true);
    expect(ownDate(job({ source: 'jobright', postedAt: NOW - DAY }))).toBe(false);
    expect(ownDate(job())).toBe(false);
  });
});

describe('how old a job is, in a row of the Jobs list', () => {
  it('says the age from the employer\'s or the site\'s date, and a day for a date without a time', () => {
    expect(ageText(job({ postedAt: NOW - 53 * MIN, postedKind: 'first' }), NOW)).toBe('53 minutes ago');
    expect(ageText(job({ postedAt: NOW - 3 * HOUR, postedKind: 'feed', source: 'site' }), NOW)).toBe('3 hours ago');
    expect(ageText(job({ postedAt: NOW - 2 * HOUR, postedKind: 'day' }), NOW)).toBe('today');
    expect(ageText(job({ postedAt: NOW - DAY, postedKind: 'day' }), NOW)).toBe('yesterday');
    expect(ageText(job({ postedAt: NOW - 4 * DAY, postedKind: 'day' }), NOW)).toBe('4 days ago');
  });
  it('says when Sobot found a job without a date, and nothing for one that was already open at the first read', () => {
    expect(ageText(job(), NOW)).toBe('found 3 hours ago');
    expect(ageText(job({ backlog: true }), NOW)).toBe('');
    // A date wins over "already open": the age is known then.
    expect(ageText(job({ backlog: true, postedAt: NOW - 2 * DAY, postedKind: 'created' }), NOW)).toBe('2 days ago');
  });
});

describe('"Left out lately", each posting once', () => {
  it('folds a role listed in many places into its newest line, with how many more were like it', () => {
    const k = (company: string, title: string, at: number) => ({ company, title, at });
    const got = skipGroups([k('Provectus', 'AI Engineer', 9), k('Rho', 'Staff Software Engineer', 8), k('Provectus', 'AI Engineer.', 7), k('provectus ', 'AI  engineer', 6), k('Provectus', 'ML Engineer', 5)]);
    expect(got.map((g) => [g.skip.company, g.skip.title, g.skip.at, g.more])).toEqual([
      ['Provectus', 'AI Engineer', 9, 2],
      ['Rho', 'Staff Software Engineer', 8, 0],
      ['Provectus', 'ML Engineer', 5, 0],
    ]);
    expect(skipGroups([])).toEqual([]);
  });
});

describe('when Sobot found a job', () => {
  it('says how soon after the employer posted it', () => {
    const posted = NOW - 3 * HOUR;
    expect(foundLine(job({ postedAt: posted, postedKind: 'first', discoveredAt: posted + 2 * MIN }), NOW)).toBe('Found 2 minutes after it was posted');
    expect(foundLine(job({ postedAt: posted, postedKind: 'created', discoveredAt: posted + 20_000 }), NOW)).toBe('Found less than a minute after it was posted');
    expect(foundLine(job({ postedAt: posted, postedKind: 'last', discoveredAt: posted + 4 * MIN }), NOW)).toBe('Found 4 minutes after it was published');
  });
  it('says a job from a board\'s first read was already open, whatever its dates', () => {
    expect(foundLine(job({ backlog: true, postedAt: NOW - 5 * DAY, postedKind: 'first', discoveredAt: NOW - MIN }), NOW)).toBe('Already open when Sobot first read this board');
    expect(foundLine(job({ backlog: true }), NOW)).toBe('Already open when Sobot first read this board');
  });
  it('only says when it was found if the date is a job site\'s, has no time of day, or is missing', () => {
    expect(foundLine(job({ source: 'jobright', postedAt: NOW - 4 * HOUR, postedKind: 'feed' }), NOW)).toBe('Found 3 hours ago');
    expect(foundLine(job({ postedAt: NOW - 20 * HOUR, postedKind: 'day' }), NOW)).toBe('Found 3 hours ago');
    expect(foundLine(job({ source: 'watchlist', postedAt: NOW - 4 * HOUR }), NOW)).toBe('Found 3 hours ago');
    expect(foundLine(job(), NOW)).toBe('Found 3 hours ago');
  });
  it('does not claim a job was found before it was posted', () => {
    expect(foundLine(job({ postedAt: NOW - HOUR, postedKind: 'first', discoveredAt: NOW - 2 * HOUR }), NOW)).toBe('Found 2 hours ago');
  });
});

describe('a posting the company took down', () => {
  it('says the day', () => {
    expect(closedLine({ closedAt: new Date(2026, 11, 8, 9, 30).getTime() }, NOW)).toBe('The company took this posting down on Dec 8');
  });
  it('adds the year when it was not this year', () => {
    expect(closedLine({ closedAt: new Date(2025, 10, 30, 12).getTime() }, NOW)).toBe('The company took this posting down on Nov 30, 2025');
  });
  it('says nothing about a posting that is still open', () => {
    expect(closedLine({}, NOW)).toBe('');
  });
});

describe('newest first', () => {
  it('goes by the employer\'s date when there is one, else by the time the job was found', () => {
    expect(newestAt(job({ postedAt: NOW - 5 * HOUR, postedKind: 'first', discoveredAt: NOW - MIN }))).toBe(NOW - 5 * HOUR);
    expect(newestAt(job({ source: 'jobright', postedAt: NOW - HOUR, postedKind: 'feed', discoveredAt: NOW - 2 * DAY }))).toBe(NOW - 2 * DAY);
    expect(newestAt(job({ discoveredAt: NOW - 7 * MIN }))).toBe(NOW - 7 * MIN);
  });
  it('has no time for a job that was already open at the first read and gives no date, so it cannot pass for new', () => {
    expect(newestAt(job({ backlog: true, discoveredAt: NOW - MIN }))).toBeUndefined();
    expect(newestAt(job({ backlog: true, postedAt: NOW - 9 * DAY, postedKind: 'created', discoveredAt: NOW - MIN }))).toBe(NOW - 9 * DAY);
  });
  it('puts a job posted three minutes ago above an old one found a minute ago and above a Jobright job that claims to be an hour old', () => {
    const rows = [
      { name: 'old, found just now', ...job({ backlog: true, postedAt: NOW - 12 * DAY, postedKind: 'first', discoveredAt: NOW - MIN }) },
      { name: 'Jobright, found two days ago', ...job({ source: 'jobright', postedAt: NOW - HOUR, postedKind: 'feed', discoveredAt: NOW - 2 * DAY }) },
      { name: 'posted three minutes ago', ...job({ postedAt: NOW - 3 * MIN, postedKind: 'created', discoveredAt: NOW - MIN }) },
    ];
    expect(rows.sort((a, b) => newestAt(b)! - newestAt(a)!).map((r) => r.name)).toEqual(['posted three minutes ago', 'Jobright, found two days ago', 'old, found just now']);
  });
});

describe('the state of a site', () => {
  const host = (over: Partial<HostState> = {}): HostState => ({ nextAt: NOW, strikes: 0, day: '2026-12-08', ok: 28, same: 180, failed: 0, details: 4, cleanSince: NOW - 3 * DAY - HOUR, ...over });
  it('says fine, with what the site answered today and how long it has gone without a refusal', () => {
    expect(hostLine('greenhouse', host(), NOW)).toBe('Greenhouse: fine. 212 answers today, 180 with nothing changed. No refusal for 3 days.');
    expect(hostLine('lever', host({ ok: 1, same: 0, details: 0, failed: 2, cleanSince: NOW - HOUR }), NOW)).toBe('Lever: fine. 1 answer today, 2 requests failed.');
  });
  it('says paused, until when, and why', () => {
    const h = host({ pausedUntil: new Date(2026, 11, 8, 14, 30).getTime(), strikes: 1, reason: 'Ashby said too many requests (429). Sobot waits until 14:30 and then tries again.' });
    expect(hostPaused(h, NOW)).toBe(true);
    expect(hostLine('ashby', h, NOW)).toBe('Ashby: paused until 14:30. Ashby said too many requests (429). Sobot waits until 14:30 and then tries again.');
  });
  it('says tomorrow when the pause ends after midnight', () => {
    const h = host({ pausedUntil: new Date(2026, 11, 9, 2, 5).getTime(), reason: 'Workable showed a check for robots instead of its job list' });
    expect(hostLine('workable', h, NOW)).toBe('Workable: paused until 02:05 tomorrow. Workable showed a check for robots instead of its job list.');
  });
  it('still says what happens when no reason was stored', () => {
    expect(hostLine('lever', host({ pausedUntil: NOW + 15 * MIN }), NOW)).toBe('Lever: paused until 14:15. Lever refused a request, so Sobot leaves it alone until then.');
  });
  it('is fine again once the pause is over', () => {
    const h = host({ pausedUntil: NOW - MIN, reason: 'Ashby said too many requests (429).', cleanSince: NOW - HOUR });
    expect(hostPaused(h, NOW)).toBe(false);
    expect(hostLine('ashby', h, NOW)).toBe('Ashby: fine. 212 answers today, 180 with nothing changed.');
  });
  it('does not show yesterday\'s numbers as today\'s', () => {
    expect(hostLine('greenhouse', host({ day: '2026-12-07', cleanSince: NOW - HOUR }), NOW)).toBe('Greenhouse: fine. Not asked yet today.');
  });
  it('says so when a site was never asked', () => {
    expect(hostLine('workable', undefined, NOW)).toBe('Workable: not asked yet.');
    expect(hostPaused(undefined, NOW)).toBe(false);
  });
});

describe('how many boards are read', () => {
  const tiers = (over: Partial<Record<Tier, number>> = {}): Record<Tier, number> => ({ hot: 0, warm: 0, cold: 0, parked: 0, new: 0, off: 0, ...over });
  it('gives each group with how often it is read', () => {
    expect(tierLine(tiers({ hot: 31, warm: 120, cold: 1063 }))).toBe('Sobot reads 1,214 company boards: 31 about every 5 minutes, 120 every 30 minutes, 1,063 once a day.');
  });
  it('names the boards set aside, not read yet and switched off', () => {
    expect(tierLine(tiers({ hot: 1, parked: 12, new: 40, off: 3 }))).toBe('Sobot reads 53 company boards: 1 about every 5 minutes, 12 set aside (too many open jobs for a startup, or reposted jobs), 40 waiting for their first read. 3 boards are switched off.');
    expect(tierLine(tiers({ hot: 1, off: 1 }))).toBe('Sobot reads 1 company board: 1 about every 5 minutes. 1 board is switched off.');
  });
  it('says what to do first when there is no board', () => {
    expect(tierLine(tiers())).toBe('No company board is read yet. Add a company below, or switch on the public list.');
  });
  it('takes a group the background did not count for an empty one', () => {
    expect(tierLine({ hot: 2, warm: 1 } as Record<Tier, number>)).toBe('Sobot reads 3 company boards: 2 about every 5 minutes, 1 every 30 minutes.');
    expect(tierLine({ off: 4 } as Record<Tier, number>)).toBe('No company board is read yet. Add a company below, or switch on the public list. 4 boards are switched off.');
  });
});

describe('how fast new jobs arrive', () => {
  it('says it is not measured yet when there is no measurement', () => {
    expect(lagLine(undefined)).toMatch(/not measured yet/);
  });
  it('gives the usual delay and the slow end, in words', () => {
    expect(lagLine({ median: 6.2, p90: 19, n: 23 })).toBe('New jobs reach Sobot about 6 minutes after the company posts them. Nine in ten arrive within 19 minutes (measured on the last 23 jobs).');
    expect(lagLine({ median: 0.3, p90: 150, n: 3 })).toBe('New jobs reach Sobot less than a minute after the company posts them. Nine in ten arrive within 3 hours (measured on the last 3 jobs).');
  });
});

describe('what a pace means', () => {
  it('names the wait between two requests to each site, and when to choose the pace', () => {
    expect(paceLine('gentle')).toBe('One request every 3 seconds to Greenhouse, Lever, SmartRecruiters, Recruitee, Gem, Rippling, Teamtailor and Personio, 5 seconds to Ashby, 20 seconds to Workable, 4 seconds to Workday. The safe choice to start with.');
    expect(paceLine('normal')).toMatch(/^One request every 2 seconds to Greenhouse, Lever, SmartRecruiters, Recruitee, Gem, Rippling, Teamtailor and Personio, 3 seconds to Ashby and Workday, 10 seconds to Workable. Choose it after a week/);
    expect(paceLine('fast')).toMatch(/^One request every 1.2 seconds to Greenhouse, Lever, SmartRecruiters, Recruitee, Gem, Rippling, Teamtailor and Personio, 2 seconds to Ashby and Workday, 10 seconds to Workable. Only when/);
  });
});

describe('what is going on with a board', () => {
  const board = (over: Partial<BoardRow> = {}): BoardRow => ({ id: 'greenhouse:acme', ats: 'greenhouse', token: 'acme', name: 'Acme', origin: 'pin', tier: 'hot', fails: 0, readAt: NOW - 9 * DAY, okAt: NOW - 3 * MIN, open: 12, dueAt: NOW + 2 * MIN, ...over });
  it('says how often a healthy board is read', () => {
    expect(boardLine(board(), NOW)).toBe('Read about every 5 minutes. 12 open jobs. Last read 3 minutes ago.');
    expect(boardLine(board({ tier: 'cold', open: 1, okAt: NOW - 5 * HOUR }), NOW)).toBe('Read once a day. 1 open job. Last read 5 hours ago.');
    expect(boardLine(board({ tier: 'new', okAt: undefined, readAt: undefined, open: undefined, dueAt: NOW }), NOW)).toBe('Waiting for its first read.');
  });
  it('gives the failure and when Sobot tries again', () => {
    expect(boardLine(board({ fails: 1, error: 'Greenhouse did not answer within 15 seconds', dueAt: new Date(2026, 11, 8, 14, 10).getTime() }), NOW)).toBe('Greenhouse did not answer within 15 seconds. Sobot tries again at 14:10.');
    expect(boardLine(board({ fails: 4, error: 'Greenhouse answered with an error (500).', dueAt: NOW - MIN }), NOW)).toBe('Greenhouse answered with an error (500). 4 reads in a row have failed. Sobot tries again in the next round.');
    expect(boardLine(board({ fails: 2, dueAt: undefined }), NOW)).toBe('The last read failed. 2 reads in a row have failed. Sobot tries again later.');
  });
  it('says a board that was not found gets one more try', () => {
    expect(boardLine(board({ ats: 'lever', goneAt: NOW - HOUR, fails: 1, error: 'not found', dueAt: new Date(2026, 11, 9, 13, 0).getTime() }), NOW)).toBe('Lever said this board was not found. Sobot asks once more at 13:00 tomorrow and then stops reading it.');
    expect(boardLine(board({ fails: 6, error: 'No answer', dueAt: new Date(2026, 11, 11, 9, 0).getTime() }), NOW)).toBe('No answer. 6 reads in a row have failed. Sobot tries again at Dec 11, 09:00.');
  });
  it('says why a board is not read', () => {
    expect(boardLine(board({ tier: 'off', why: 'gone', dueAt: undefined }), NOW)).toMatch(/^Greenhouse says this board does not exist any more, so Sobot stopped reading it\./);
    expect(boardLine(board({ tier: 'off', why: 'stopped', dueAt: undefined, fails: 3, error: 'timed out' }), NOW)).toBe('You stopped it. Sobot does not read it.');
    expect(boardLine(board({ tier: 'parked', why: 'reposts', dueAt: undefined }), NOW)).toBe('It reposts the jobs of other employers, so Sobot does not read it.');
    expect(boardLine(board({ tier: 'parked', why: 'large', open: 260 }), NOW)).toBe('It lists 260 jobs, more than your startup size limit, so nothing is saved from it. Sobot looks again every 14 days.');
  });
  it('does not say a board is read, or waits for a read, when it has no time for a next read', () => {
    // What switching the public list off leaves behind: the board keeps its group but is not read.
    const idle = boardLine(board({ origin: 'directory', tier: 'cold', dueAt: undefined, okAt: NOW - 2 * DAY }), NOW);
    expect(idle).toBe('Sobot is not reading it now. Boards from the public list are read only while that list is switched on.');
    expect(boardLine(board({ origin: 'directory', tier: 'new', okAt: undefined, readAt: undefined, open: undefined, dueAt: undefined }), NOW)).toBe(idle);
    expect(boardLine(board({ origin: 'learned', tier: 'warm', dueAt: undefined }), NOW)).toBe('Sobot is not reading it now.');
  });
});

describe('which board a job is on', () => {
  const j = (over: Partial<Pick<Job, 'id' | 'url' | 'applyUrl' | 'keys'>>) => ({ id: 'url:example.com/x', url: 'https://example.com/x', ...over });
  it('reads it from the posting link, in any case of letters', () => {
    expect(boardOfJob(j({ url: 'https://jobs.lever.co/YoungCo/1b2c3d4e-0000-4000-8000-000000000001' }))).toBe('lever:youngco');
    expect(boardOfJob(j({ url: 'https://jobs.ashbyhq.com/acme/5f6a7b8c-0000-4000-8000-000000000002/application' }))).toBe('ashby:acme');
  });
  it('reads it from the application link when the posting is on the company\'s own site', () => {
    expect(boardOfJob(j({ url: 'https://careers.acme.example.com/open-roles?gh_jid=4567', applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/4567' }))).toBe('greenhouse:acme');
  });
  it('falls back to the keys the job is stored under, also for a second profile', () => {
    expect(boardOfJob(j({ id: 'greenhouse:acme:4567', url: 'https://careers.acme.example.com/roles/4567' }))).toBe('greenhouse:acme');
    expect(boardOfJob(j({ id: 'pabc123~url:careers.acme.example.com/roles/4567', url: 'https://careers.acme.example.com/roles/4567', keys: ['pabc123~greenhouse:?:4567', 'pabc123~workable:youngco:AB12CD'] }))).toBe('workable:youngco');
  });
  it('gives nothing for a job that is on no board Sobot reads', () => {
    expect(boardOfJob(j({ url: 'https://jobright.ai/jobs/info/abc123' }))).toBeUndefined();
    expect(boardOfJob(j({ id: 'greenhouse:?:4567', url: 'https://careers.acme.example.com/open-roles?gh_jid=4567' }))).toBeUndefined();
    expect(boardOfJob(j({ id: 'bamboohr:acme:12', url: 'https://acme.bamboohr.com/careers/12' }))).toBeUndefined();
  });
  it('does not take the "j" of a short Workable link for a board', () => {
    // Older versions saved apply.workable.com/j/CODE under "workable:j:CODE", and every Workable job still carries that key.
    expect(boardOfJob(j({ id: 'workable:j:AB12CD', url: 'https://apply.workable.com/j/AB12CD' }))).toBeUndefined();
    expect(boardOfJob(j({ id: 'pabc123~workable:?:AB12CD', url: 'https://apply.workable.com/j/AB12CD', keys: ['pabc123~workable:j:AB12CD'] }))).toBeUndefined();
    expect(boardOfJob(j({ id: 'workable:?:AB12CD', url: 'https://apply.workable.com/j/AB12CD', keys: ['workable:j:AB12CD', 'workable:youngco:AB12CD'] }))).toBe('workable:youngco');
  });
});

describe('a reason as a sentence', () => {
  it('starts with a capital and ends with one full stop', () => {
    expect(sentence('the job is not fully remote, or does not say that it is')).toBe('The job is not fully remote, or does not say that it is.');
    expect(sentence('Already a sentence.')).toBe('Already a sentence.');
    expect(sentence(undefined)).toBe('');
  });
});

describe('the line about kept postings', () => {
  it('says how many are kept, and nothing while there are none', () => {
    expect(keptLine(undefined)).toBe('');
    expect(keptLine(0)).toBe('');
    expect(keptLine(1)).toBe('1 posting is kept under All postings.');
    expect(keptLine(412340)).toBe('412,340 postings are kept under All postings.');
  });

  it('says so while stored postings are looked through after the filters changed', () => {
    expect(keptLine(12000, { done: 3000, total: 12000 })).toBe('12,000 postings are kept under All postings. Your filters changed: Sobot is looking through them (3,000 of 12,000), and reads the boards with a posting that fits now first.');
  });
});

describe('namedLine: what job sites told Sobot today', () => {
  const NOW = new Date(2026, 11, 9, 14, 15).getTime();
  const day = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const stat = (cards: number, learned: number, nudged: number, at = NOW) => ({ at, day: day(at), today: { cards, learned, nudged }, all: { cards, learned, nudged } });

  it('says nothing when no site showed anything new and no board waits', () => {
    expect(namedLine(undefined, 0, NOW)).toBe('');
    expect(namedLine({ jobright: stat(0, 0, 0) }, undefined, NOW)).toBe('');
    // Yesterday's cards are not today's.
    expect(namedLine({ jobright: stat(9, 1, 2, NOW - 86_400_000) }, 0, NOW)).toBe('');
  });
  it('says how many cards, which boards were new and which were read early', () => {
    expect(namedLine({ jobright: stat(12, 1, 3) }, 0, NOW)).toBe('Today Jobright showed 12 new job cards: 1 company board Sobot did not know, 3 boards moved ahead to be read at once.');
    expect(namedLine({ jobright: stat(1, 0, 0) }, 0, NOW)).toBe('Today Jobright showed 1 new job card.');
    expect(namedLine({ jobright: stat(4, 0, 2) }, 1, NOW)).toBe('Today Jobright showed 4 new job cards: 2 boards moved ahead to be read at once. 1 board waits for that read now.');
  });
  it('names every site that showed something', () => {
    expect(namedLine({ jobright: stat(2, 0, 0), builtin: stat(3, 1, 0) }, 0, NOW)).toBe('Today Jobright and Built In showed 5 new job cards: 1 company board Sobot did not know.');
  });
  it('still says that boards wait when the cards came yesterday', () => {
    expect(namedLine({ jobright: stat(9, 0, 2, NOW - 86_400_000) }, 2, NOW)).toBe('2 boards are about to be read ahead of their turn, because a job site named the company.');
  });
});

describe('the Sources page: what each source brought and how late it is', () => {
  const NOW = new Date(2026, 11, 9, 14, 15).getTime();
  const MINUTE = 60_000, H = 60 * MINUTE;
  const day = '2026-12-09';
  const none = { sites: [], readers: [], patrol: [] };

  it('says what a source showed in a few words', () => {
    expect(tallyText(undefined)).toBe('Nothing new');
    expect(tallyText({ cards: 0, learned: 0, nudged: 0 })).toBe('Nothing new');
    expect(tallyText({ cards: 1, learned: 0, nudged: 0 })).toBe('1 new job card');
    expect(tallyText({ cards: 12, learned: 1, nudged: 2, kept: 3 })).toBe('12 new job cards, 1 company board learned, 2 boards read early, 3 jobs kept');
  });
  it('measures how late a source is only from three dated cards on', () => {
    expect(lateText(undefined)).toBe('–');
    expect(lateText({ cards: 9, learned: 0, nudged: 0 })).toBe('–');
    expect(lateText({ cards: 9, learned: 0, nudged: 0, dated: 2, lateMs: 2 * H })).toBe('–');
    expect(lateText({ cards: 9, learned: 0, nudged: 0, dated: 4, lateMs: 12 * H })).toBe('About 3 hours after posting (4 dated cards)');
    expect(lateText({ cards: 9, learned: 0, nudged: 0, dated: 3, lateMs: 75 * H })).toBe('About 1 day after posting (3 dated cards)');
    expect(lateText({ cards: 9, learned: 0, nudged: 0, dated: 5, lateMs: 60_000 })).toBe('Less than a minute after posting (5 dated cards)');
  });
  it('lists company boards alone while no job site is on or ever showed anything', () => {
    expect(sourceRows(undefined, none, NOW)).toEqual([{ id: 'boards', name: 'Company job boards', how: 'Asked directly, every few minutes', today: 'Nothing new', all: 'See "All postings"', late: '–' }]);
  });
  it('gives the boards their own measured delay and today\'s numbers', () => {
    const run = { at: NOW, tookMs: 0, day, fresh: 40, kept: 3, role: 0, place: 0, abroad: 0, large: 0, old: 0, closed: 0, scored: 0 };
    const [boards] = sourceRows({ lag: { median: 4, p90: 30, n: 12 }, run, sources: {} }, none, NOW);
    expect(boards.today).toBe('40 new postings, 3 jobs kept');
    expect(boards.late).toBe('About 4 minutes after posting (12 jobs)');
    // Yesterday's run is not today's.
    expect(sourceRows({ run: { ...run, day: '2026-12-08' }, sources: {} }, none, NOW)[0].today).toBe('Nothing new');
  });
  it('lists a job site that is switched on, or that ever showed something, in a fixed order, and says how it is read', () => {
    const sources = {
      jobright: { at: NOW, day, today: { cards: 6, learned: 0, nudged: 1 }, all: { cards: 60, learned: 4, nudged: 9 } },
      remoteok: { at: NOW - 30 * H, day: '2026-12-08', today: { cards: 5, learned: 0, nudged: 1, kept: 2 }, all: { cards: 5, learned: 0, nudged: 1, kept: 2, dated: 3, lateMs: 78 * H } },
      builtin: { at: NOW, day, today: { cards: 4, learned: 0, nudged: 1, kept: 2 }, all: { cards: 4, learned: 0, nudged: 1, kept: 2 } },
    };
    const rows = sourceRows({ sources }, { sites: ['hn', 'remotive'], readers: ['builtin', 'linkedin'], patrol: ['builtin', 'indeed'] }, NOW);
    expect(rows.map((r) => r.id)).toEqual(['boards', 'jobright', 'hn', 'remoteok', 'remotive', 'builtin', 'linkedin']);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.jobright).toMatchObject({ name: 'Jobright', today: '6 new job cards, 1 board read early', all: '60 new job cards, 4 company boards learned, 9 boards read early', late: '–' });
    expect(by.hn).toMatchObject({ how: 'Public feed, every 10 minutes', today: 'Nothing new', all: 'Nothing new' });
    expect(by.remotive.how).toBe('Public feed, every 6.5 hours');
    // Switched off since, and nothing today: what it brought before stays, with its measured delay.
    expect(by.remoteok).toMatchObject({ how: 'Public feed (switched off)', today: 'Nothing new', all: '5 new job cards, 1 board read early, 2 jobs kept', late: 'About 1 day after posting (3 dated cards)' });
    expect(by.builtin.how).toBe('Pages you open, and your saved searches by itself');
    expect(by.linkedin.how).toBe('Pages you open');
  });
});
