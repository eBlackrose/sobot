import { describe, expect, it } from 'vitest';
import { dupKey } from '../../src/shared/ats';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { autoApply, cardFinder, clickedRow, mayPress, scoreOrder, twinApplying, twinTaken, whyNotAuto, withoutTwins } from '../../src/shared/startup';
import type { Job, Settings } from '../../src/shared/types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 11, 8, 12);
const s: Settings = { ...DEFAULT_SETTINGS, target: 'fullstack', country: 'United States' };

/** A remote full-stack job on a followed company's Greenhouse board, each id at its own company. */
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id: `greenhouse:acme:${id}`,
  profileId: 'default',
  source: 'watchlist',
  ats: 'greenhouse',
  title: 'Full Stack Engineer',
  company: `Acme ${id}`,
  location: 'Remote, United States',
  remote: true,
  url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  applyUrl: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  discoveredAt: now,
  status: 'new',
  statusAt: now,
  ...over,
});
const ids = (jobs: Job[]) => jobs.map((j) => j.id.split(':')[2]);

describe('what autopilot leaves for the person since the feed', () => {
  const rules = { autoApplyUnknown: true, minScore: 60, autoApplyBoardsUnder: 0, feedMaxAgeDays: 14 };
  const yes = { kind: 'yes' as const, why: '11-50 people, founded 2023' };
  const unknown = { kind: 'unknown' as const, why: 'company size and founding year not known' };
  const good = { status: 'new' as const, applyUrl: 'https://jobs.lever.co/acme/ab-12', score: 80 };

  it('leaves a posting the company took down', () => {
    expect(whyNotAuto(good, yes, rules, now)).toBeUndefined();
    for (const source of ['board', 'watchlist', 'jobright', 'manual'] as const) expect(whyNotAuto({ ...good, source, closedAt: now - HOUR }, yes, rules, now), source).toBe('the company took this posting down');
    expect(autoApply({ ...good, closedAt: now - HOUR }, yes, rules, now)).toBe(false);
  });
  it('does not apply by itself to a public-list company of unknown size', () => {
    const listed = { ...good, source: 'board' as const };
    const why = 'the company came from the public list and its size is not known';
    // "Apply when size is unknown" is on, and still no: nobody chose this company.
    expect(whyNotAuto(listed, unknown, rules, now)).toBe(why);
    expect(autoApply(listed, unknown, rules, now)).toBe(false);
    expect(whyNotAuto({ ...listed, companyInfo: { openJobs: 3 } }, unknown, rules, now)).toBe(why);
    // 0 means never, whatever the board's count says.
    expect(whyNotAuto({ ...listed, companyInfo: { openJobs: 0 } }, unknown, rules, now)).toBe(why);
    // A list company that is known to be a startup is applied to like any other.
    expect(whyNotAuto(listed, yes, rules, now)).toBeUndefined();
    expect(autoApply(listed, yes, rules, now)).toBe(true);
    // The same job at a company the person follows is not held back.
    expect(whyNotAuto({ ...good, source: 'watchlist' }, unknown, rules, now)).toBeUndefined();
  });
  it('applies to a list company of unknown size only when its board is as small as the person allowed', () => {
    const small = { ...rules, autoApplyBoardsUnder: 10 };
    const listed = (openJobs?: number) => ({ ...good, source: 'board' as const, companyInfo: { openJobs } });
    const why = 'the company came from the public list and its size is not known';
    expect(whyNotAuto(listed(8), unknown, small, now)).toBeUndefined();
    expect(whyNotAuto(listed(10), unknown, small, now)).toBeUndefined();
    expect(whyNotAuto(listed(11), unknown, small, now)).toBe(why);
    // A board whose size was never counted is not a small board.
    expect(whyNotAuto(listed(), unknown, small, now)).toBe(why);
    expect(whyNotAuto({ ...good, source: 'board' }, unknown, small, now)).toBe(why);
    // List companies have their own setting: the one for Jobright and followed companies does not decide here.
    expect(whyNotAuto(listed(8), unknown, { ...small, autoApplyUnknown: false }, now)).toBeUndefined();
    // The small board lifts only this one reason.
    expect(whyNotAuto({ ...listed(8), score: 40 }, unknown, small, now)).toBe('fit 40 is under your minimum of 60');
    expect(whyNotAuto({ ...listed(8), score: undefined }, unknown, small, now)).toBe('no fit score yet');
  });
  it('leaves a posting that was already old when its board was first read', () => {
    const old = { ...good, source: 'watchlist' as const, backlog: true, postedAt: now - 20 * DAY };
    expect(whyNotAuto(old, yes, rules, now)).toBe('the posting is more than 14 days old');
    expect(whyNotAuto({ ...old, source: 'board' }, yes, rules, now)).toBe('the posting is more than 14 days old');
    expect(autoApply(old, yes, rules, now)).toBe(false);
    // The limit is the person's setting.
    expect(whyNotAuto(old, yes, { ...rules, feedMaxAgeDays: 30 }, now)).toBeUndefined();
    expect(whyNotAuto({ ...old, postedAt: now - 8 * DAY }, yes, { ...rules, feedMaxAgeDays: 7 }, now)).toBe('the posting is more than 7 days old');
    expect(whyNotAuto({ ...old, postedAt: now - 2 * DAY }, yes, { ...rules, feedMaxAgeDays: 1 }, now)).toBe('the posting is more than 1 day old');
    // Not old yet, found after the first read, or without a date: nothing to hold against it.
    expect(whyNotAuto({ ...old, postedAt: now - 13 * DAY }, yes, rules, now)).toBeUndefined();
    expect(whyNotAuto({ ...old, postedAt: now - 14 * DAY }, yes, rules, now)).toBeUndefined();
    expect(whyNotAuto({ ...old, postedAt: now - 14 * DAY - 1 }, yes, rules, now)).toBe('the posting is more than 14 days old');
    expect(whyNotAuto({ ...old, backlog: false }, yes, rules, now)).toBeUndefined();
    expect(whyNotAuto({ ...old, backlog: undefined }, yes, rules, now)).toBeUndefined();
    expect(whyNotAuto({ ...old, postedAt: undefined }, yes, rules, now)).toBeUndefined();
    // The lasting reason is said before the one that goes away by itself.
    expect(whyNotAuto({ ...old, score: undefined }, yes, rules, now)).toBe('the posting is more than 14 days old');
  });
  it('says the older reasons first, in the order they always had', () => {
    const listed = { ...good, source: 'board' as const, backlog: true, postedAt: now - 20 * DAY };
    expect(whyNotAuto(listed, { kind: 'no', why: '5000 people (your limit is 50)' }, rules, now)).toBe('5000 people (your limit is 50)');
    expect(whyNotAuto({ ...listed, applyUrl: undefined }, unknown, rules, now)).toBe('no application link');
    expect(whyNotAuto({ ...listed, applyUrl: 'https://acme.wd1.myworkdayjobs.com/careers/job/1' }, unknown, rules, now)).toBe('the form is on myworkdayjobs.com, which Sobot cannot fill');
    expect(whyNotAuto(listed, unknown, rules, now)).toBe('the company came from the public list and its size is not known');
  });
  it('treats Jobright jobs and jobs added by hand exactly as before', () => {
    for (const source of ['jobright', 'manual'] as const) {
      // Nothing of the feed's rules reaches them: not the list rule, not the age rule.
      const j = { ...good, source, backlog: true, postedAt: now - 60 * DAY, companyInfo: { openJobs: 500 } };
      expect(whyNotAuto(j, unknown, rules, now), source).toBeUndefined();
      expect(whyNotAuto(j, unknown, { ...rules, autoApplyBoardsUnder: 10 }, now), source).toBeUndefined();
      expect(autoApply(j, unknown, rules, now), source).toBe(true);
      // "Apply when size is unknown" still decides for them, and the small-board setting does not open a way around it.
      expect(whyNotAuto(j, unknown, { ...rules, autoApplyUnknown: false }, now), source).toBe('company size and founding year not known');
      expect(whyNotAuto({ ...j, companyInfo: { openJobs: 3 } }, unknown, { ...rules, autoApplyUnknown: false, autoApplyBoardsUnder: 10 }, now), source).toBe('company size and founding year not known');
      expect(whyNotAuto({ ...j, score: 40 }, yes, rules, now), source).toBe('fit 40 is under your minimum of 60');
    }
    // A job saved before the feed has no source-dependent fields at all, and callers from then pass only the two old settings.
    const before = { autoApplyUnknown: true, minScore: 60 };
    expect(whyNotAuto(good, unknown, before)).toBeUndefined();
    expect(whyNotAuto(good, unknown, { ...before, autoApplyUnknown: false })).toBe('company size and founding year not known');
    // Without the feed's settings the careful answer holds: never for a list company, 14 days for an old posting.
    expect(whyNotAuto({ ...good, source: 'board', companyInfo: { openJobs: 2 } }, unknown, before)).toBe('the company came from the public list and its size is not known');
    expect(whyNotAuto({ ...good, source: 'watchlist', backlog: true, postedAt: now - 20 * DAY }, yes, before, now)).toBe('the posting is more than 14 days old');
  });
});

describe('twins: one opening under two rows', () => {
  const mine = job('1', { company: 'Acme', title: 'Senior Full Stack Engineer' });
  const twin = (over: Partial<Job> = {}) => job('2', { company: 'Acme, Inc.', title: 'Sr. Full-Stack Engineer', ...over });

  it('finds a twin that was queued, applied to, answered, failed or is waiting for the person', () => {
    for (const status of ['queued', 'applying', 'needs_review', 'applied', 'failed', 'interview', 'rejected', 'offer'] as const) {
      expect(twinTaken(mine, [mine, twin({ status })])?.id, status).toBe('greenhouse:acme:2');
    }
  });
  it('does not count a twin that is still new or was skipped, the row itself, or another opening', () => {
    expect(twinTaken(mine, [mine, twin({ status: 'new' })])).toBeUndefined();
    expect(twinTaken(mine, [mine, twin({ status: 'skipped' })])).toBeUndefined();
    const applied = { ...mine, status: 'applied' as const };
    expect(twinTaken(applied, [applied])).toBeUndefined();
    expect(twinTaken(mine, [mine, twin({ status: 'applied', title: 'Staff Full Stack Engineer' })])).toBeUndefined();
    expect(twinTaken(mine, [mine, twin({ status: 'applied', company: 'Young Co' })])).toBeUndefined();
    // Another profile's application is not this profile's.
    expect(twinTaken(mine, [mine, twin({ status: 'applied', profileId: 'p2' })])).toBeUndefined();
    expect(twinTaken(mine, [])).toBeUndefined();
  });
  it('uses the stored opening key when a row has one, and works it out when not', () => {
    const key = dupKey('default', 'Acme', 'Senior Full Stack Engineer');
    expect(twinTaken({ ...mine, dupKey: key }, [twin({ status: 'applied' })])?.id).toBe('greenhouse:acme:2');
    expect(twinTaken(mine, [twin({ status: 'applied', dupKey: key })])?.id).toBe('greenhouse:acme:2');
    // The stored key wins over what the row says today.
    expect(twinTaken({ ...mine, dupKey: 'default|youngco|designer' }, [twin({ status: 'applied' })])).toBeUndefined();
    expect(twinTaken({ id: 'x', profileId: 'default', company: 'ACME', title: 'senior full stack engineer' }, [twin({ status: 'queued' })])?.id).toBe('greenhouse:acme:2');
  });
  it('drops jobs with a taken twin and keeps one job per opening, the first in the given order', () => {
    const us = job('1', { company: 'Acme', location: 'Remote, United States' });
    const canada = job('2', { company: 'Acme', location: 'Remote, Canada' });
    const young = job('3', { company: 'Young Co' });
    const youngApplied = job('4', { company: 'Young Co', status: 'applied' });
    const birch = job('5', { company: 'Birch' });
    const birchSkipped = job('6', { company: 'Birch', status: 'skipped' });
    const all = [us, canada, young, youngApplied, birch, birchSkipped];
    expect(ids(withoutTwins([us, canada, young, birch], all))).toEqual(['1', '5']);
    expect(ids(withoutTwins([birch, canada, us], all))).toEqual(['5', '2']);
    expect(withoutTwins([], all)).toEqual([]);
    // A twin waiting for the person blocks as well: a submit without a confirmation is never tried again under another link.
    expect(withoutTwins([us], [us, { ...canada, status: 'needs_review' }])).toEqual([]);
    // Without twins nothing is dropped and the order stays.
    expect(ids(withoutTwins([birch, young, us], [us, young, birch]))).toEqual(['5', '3', '1']);
    // A row is never its own twin, also when another row of the opening comes after it in the list.
    const queued = { ...us, status: 'queued' as const };
    expect(ids(withoutTwins([queued], [queued]))).toEqual(['1']);
    expect(withoutTwins([queued], [queued, { ...canada, status: 'applied' }])).toEqual([]);
  });
  it('goes through a long job list once, not once for every job that passes', () => {
    // Rows without a stored opening key have it worked out from company and title each time it is asked for.
    let reads = 0;
    const counted = (j: Job): Job => Object.defineProperty({ ...j }, 'company', { get: () => (reads++, j.company), enumerable: true });
    const applied = Array.from({ length: 300 }, (_, i) => counted(job(`a${i}`, { status: 'applied' })));
    const fresh = Array.from({ length: 300 }, (_, i) => counted(job(`n${i}`)));
    expect(withoutTwins(fresh, [...applied, ...fresh])).toHaveLength(300);
    // 300 jobs against 300 applications: 600 names to read. One by one against each other it would be 90,000.
    expect(reads).toBeLessThan(3000);
  });
});

describe('which job gets its fit score next', () => {
  const elsewhere = 'https://careers.example.com/acme/1';

  it('scores the jobs autopilot would queue first, newest first, then other recent jobs that pass the rules', () => {
    const jobs = [
      job('days3', { postedAt: now - 3 * DAY }),
      job('elsewhere20d', { applyUrl: elsewhere, postedAt: now - 20 * DAY }),
      job('listed5h', { source: 'board', postedAt: now - 5 * HOUR }),
      job('hour', { postedAt: now - HOUR }),
      job('backlog40', { backlog: true, postedAt: now - 40 * DAY }),
      job('old30', { postedAt: now - 30 * DAY }),
      job('jobright', { source: 'jobright', postedAt: now - HOUR }),
      job('tried', { scoreTries: 3, postedAt: now - HOUR }),
      job('twice', { scoreTries: 2, postedAt: now - 2 * DAY }),
      job('elsewhere2h', { applyUrl: elsewhere, postedAt: now - 2 * HOUR }),
      job('scored', { score: 70, postedAt: now - HOUR }),
      job('skipped', { status: 'skipped', postedAt: now - HOUR }),
      job('queued', { status: 'queued', postedAt: now - HOUR }),
      job('closed', { closedAt: now - HOUR, postedAt: now - 2 * HOUR }),
      job('backend', { title: 'Backend Engineer', postedAt: now - HOUR }),
      job('big', { companyInfo: { size: '1,001-5,000', founded: 2001 }, postedAt: now - HOUR }),
      job('found30m', { discoveredAt: now - 30 * 60_000 }),
      job('byhand', { source: 'manual', title: 'Backend Engineer', discoveredAt: now - 10 * 60_000 }),
    ];
    expect(ids(scoreOrder(jobs, s, now))).toEqual(['byhand', 'found30m', 'hour', 'twice', 'days3', 'old30', 'elsewhere2h', 'listed5h']);
    expect(scoreOrder([], s, now)).toEqual([]);
  });
  it('moves a list company to the front once the person allows its small board', () => {
    const jobs = [job('followed', { postedAt: now - DAY }), job('listed', { source: 'board', postedAt: now - HOUR, companyInfo: { openJobs: 8 } })];
    expect(ids(scoreOrder(jobs, s, now))).toEqual(['followed', 'listed']);
    expect(ids(scoreOrder(jobs, { ...s, autoApplyBoardsUnder: 10 }, now))).toEqual(['listed', 'followed']);
  });
  it('counts the days of the second group from the posting date, or from when it was found', () => {
    const jobs = [job('posted10d', { applyUrl: elsewhere, postedAt: now - 10 * DAY }), job('found1d', { applyUrl: elsewhere, discoveredAt: now - DAY }), job('found20d', { applyUrl: elsewhere, discoveredAt: now - 20 * DAY })];
    expect(ids(scoreOrder(jobs, s, now))).toEqual(['found1d', 'posted10d']);
    expect(ids(scoreOrder(jobs, { ...s, feedMaxAgeDays: 7 }, now))).toEqual(['found1d']);
    expect(ids(scoreOrder(jobs, { ...s, feedMaxAgeDays: 30 }, now))).toEqual(['found1d', 'posted10d', 'found20d']);
    // Posted exactly that many days ago is still within them.
    expect(ids(scoreOrder(jobs, { ...s, feedMaxAgeDays: 10 }, now))).toEqual(['found1d', 'posted10d']);
  });
  it('does not take a posting of unknown age for the newest one', () => {
    // Already open when its board was first read, and the site gave no date: when Sobot found it says nothing about its age.
    const jobs = [job('nodate', { backlog: true, discoveredAt: now - 60_000 }), job('days3', { postedAt: now - 3 * DAY }), job('hour', { postedAt: now - HOUR }), job('found2h', { discoveredAt: now - 2 * HOUR })];
    expect(ids(scoreOrder(jobs, s, now))).toEqual(['hour', 'found2h', 'days3', 'nodate']);
    // The same among the jobs autopilot would not queue. It still counts as found lately, so it is not left out.
    const others = [job('nodate', { applyUrl: elsewhere, backlog: true, discoveredAt: now - 60_000 }), job('days3', { applyUrl: elsewhere, postedAt: now - 3 * DAY })];
    expect(ids(scoreOrder(others, s, now))).toEqual(['days3', 'nodate']);
    // With a date, a posting from the first read is ordered by that date like any other.
    const dated = [job('days3', { postedAt: now - 3 * DAY }), job('backlog1d', { backlog: true, postedAt: now - DAY })];
    expect(ids(scoreOrder(dated, s, now))).toEqual(['backlog1d', 'days3']);
  });
  it('does not spend the first scores on a job whose twin is taken, or on two rows of one opening', () => {
    const other = job('other', { postedAt: now - 2 * DAY });
    const applied = job('applied', { company: 'Acme', status: 'applied', score: 85 });
    const again = job('again', { company: 'Acme', postedAt: now - HOUR });
    expect(ids(scoreOrder([again, applied, other], s, now))).toEqual(['other', 'again']);
    const us = job('us', { company: 'Young Co', postedAt: now - HOUR });
    const second = job('second', { company: 'Young Co', postedAt: now - 3 * HOUR });
    expect(ids(scoreOrder([second, other, us], s, now))).toEqual(['us', 'other', 'second']);
  });
});

describe("Jobright's auto-apply button and the jobs Sobot already has", () => {
  // The feed found it first under the board's spelling; Jobright writes the company another way.
  const feedRow = (over: Partial<Job> = {}) => job('77', { company: 'Acme', dupKey: dupKey('default', 'Acme', 'Full Stack Engineer'), ...over });
  const card = { key: 'abcdef0123456789abcd', company: 'Acme, Inc.', title: 'Full Stack Engineer' };

  it('finds the row by Jobright id, else by the opening, else by the old loose match', () => {
    const byId = job('1', { company: 'Other', jobrightId: card.key });
    expect(cardFinder([feedRow(), byId], 'default')(card)).toBe(byId);
    const row = feedRow();
    expect(cardFinder([row], 'default')(card)).toBe(row);
    // A row from before the opening key, under the same spelling.
    const old = job('2', { company: 'Acme, Inc.', title: 'Full-Stack Engineer!' });
    expect(cardFinder([old], 'default')({ ...card, title: 'Full Stack Engineer' })).toBe(old);
    expect(cardFinder([job('3')], 'default')(card)).toBeUndefined();
  });

  it('prefers the row of an opening that was acted on', () => {
    const fresh = feedRow({ id: 'greenhouse:acme:78', discoveredAt: now - DAY });
    const applied = feedRow({ status: 'applied', appliedAt: now });
    expect(cardFinder([fresh, applied], 'default')(card)).toBe(applied);
  });

  it('presses only for an unknown job or a new one with no twin acted on', () => {
    expect(mayPress(undefined, undefined)).toBe(true);
    expect(mayPress(feedRow(), undefined)).toBe(true);
    for (const status of ['queued', 'applying', 'needs_review', 'failed', 'applied', 'skipped', 'rejected'] as const) expect(mayPress(feedRow({ status }), undefined), status).toBe(false);
    expect(mayPress(feedRow({ closedAt: now }), undefined)).toBe(false);
    expect(mayPress(feedRow(), feedRow({ id: 'x', status: 'queued' }))).toBe(false);
  });

  it('never presses for a job applied under another spelling of the company', () => {
    const applied = feedRow({ status: 'applied', appliedAt: now });
    const all = [applied];
    const known = cardFinder(all, 'default')(card);
    expect(known).toBe(applied);
    expect(mayPress(known, known && twinTaken(known, all))).toBe(false);
  });

  it('records a press on one row only', () => {
    const row = feedRow({ jobrightId: card.key });
    expect(clickedRow(card.key, [row])).toBe(row);
    expect(clickedRow('nobody', [row])).toBeUndefined();
    // Two rows of the id: the first, never both; none once one holds an application.
    const second = feedRow({ id: 'jobright:x', jobrightId: card.key });
    expect(clickedRow(card.key, [row, second])).toBe(row);
    expect(clickedRow(card.key, [row, { ...second, appliedAt: now, status: 'applied' }])).toBeUndefined();
    // A twin of the opening was already applied to under another posting.
    expect(clickedRow(card.key, [row, feedRow({ id: 'greenhouse:acme:78', status: 'applied', appliedAt: now })])).toBeUndefined();
  });
});

describe('the queue and a twin being applied to', () => {
  const twin = (status: Job['status']) => job('78', { company: 'Acme', status });
  const mine = job('77', { company: 'Acme, Inc.', status: 'queued' });

  it('finds a twin that is being applied to or further', () => {
    for (const status of ['applying', 'needs_review', 'applied', 'interview', 'offer', 'rejected', 'failed'] as const) expect(twinApplying(mine, [mine, twin(status)])?.id, status).toBe('greenhouse:acme:78');
  });
  it('lets the first of two queued twins go, and ignores new and skipped rows', () => {
    for (const status of ['queued', 'new', 'skipped'] as const) expect(twinApplying(mine, [mine, twin(status)]), status).toBeUndefined();
    expect(twinApplying(mine, [mine])).toBeUndefined();
    expect(twinApplying(mine, [mine, job('79', { company: 'Acme', title: 'Designer', status: 'applied' })])).toBeUndefined();
  });
});
