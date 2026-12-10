import { describe, expect, it } from 'vitest';
import { appliedFromJob, appliedRow, firmNote, ledgerOf, maySubmit, sentNote } from '../../src/shared/ledger';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { autoApply, mayPress, onePerFirm, scoreOrder, whyNotAuto } from '../../src/shared/startup';
import type { Job, Settings } from '../../src/shared/types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date(2026, 11, 9, 15).getTime();

const job = (id: string, over: Partial<Job> = {}): Job => ({
  id: `greenhouse:acme:${id}`,
  profileId: 'default',
  source: 'watchlist',
  ats: 'greenhouse',
  title: 'Full Stack Engineer',
  company: 'Acme',
  url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  applyUrl: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  discoveredAt: now,
  status: 'new',
  statusAt: now,
  ...over,
});
const press = (j: Job, at = now - HOUR) => appliedRow(j, { at, via: 'sobot', by: 'bot' });

describe('the applied ledger', () => {
  it('writes a press down under every key of the job, its opening and its company', () => {
    const row = press(job('1', { keys: ['greenhouse:?:1'], company: 'Acme, Inc.' }));
    expect(row).toMatchObject({ id: 'greenhouse:acme:1', keys: ['greenhouse:acme:1', 'greenhouse:?:1'], dupKey: 'default|acme|fullstackengineer', firm: 'default|acme', by: 'bot', via: 'sobot' });
    expect(row.confirmedAt).toBeUndefined();
    expect(row.earlier).toBeUndefined();
  });

  it('finds the press again after the job row was deleted and the posting came back under another row', () => {
    const led = ledgerOf([press(job('1', { keys: ['greenhouse:?:1'] }))]);
    // The same id.
    expect(led.sent(job('1'))).toBeTruthy();
    // Another row that knows the posting only under its other key.
    expect(led.sent(job('9', { id: 'url:example.com/jobs/1', keys: ['greenhouse:?:1'], company: 'Other', title: 'Other' }))).toBeTruthy();
    // Another link to the same opening: same company and title.
    expect(led.sent(job('2', { company: 'ACME Inc', title: 'Full-Stack Engineer' }))).toBeTruthy();
    // Another opening at the company, and the same title elsewhere, are not it.
    expect(led.sent(job('3', { title: 'Data Engineer' }))).toBeUndefined();
    expect(led.sent(job('4', { company: 'Globex' }))).toBeUndefined();
    // Another profile's press is not this profile's.
    expect(led.sent(job('1', { id: 'p2~greenhouse:acme:1', profileId: 'p2' }))).toBeUndefined();
  });

  it('knows a company had an application lately, for another opening only', () => {
    const led = ledgerOf([press(job('1'), now - 10 * DAY)]);
    const other = job('2', { title: 'Data Engineer' });
    expect(led.firm(other, now, 30)?.id).toBe('greenhouse:acme:1');
    expect(led.firm(other, now, 7)).toBeUndefined();
    expect(led.firm(other, now, 0)).toBeUndefined();
    // The same opening is `sent`'s business, not this rule's.
    expect(led.firm(job('5'), now, 30)).toBeUndefined();
    expect(led.firm(job('6', { company: 'Globex', title: 'Data Engineer' }), now, 30)).toBeUndefined();
  });

  it('counts every press since midnight toward the day, confirmed or not, but not one read from an Applied list', () => {
    const rows = [
      press(job('1'), now - HOUR),
      appliedRow(job('2', { title: 'B' }), { at: now - 2 * HOUR, via: 'manual', by: 'person', confirmed: true }),
      appliedRow(job('3', { title: 'C' }), { at: now - HOUR, via: 'jobright', by: 'bot', earlier: true, confirmed: true }),
      press(job('4', { title: 'D' }), now - 20 * HOUR),
    ];
    expect(ledgerOf(rows).today(now)).toBe(2);
  });

  it('turns jobs from before the ledger into rows: applications, and presses that were never confirmed', () => {
    expect(appliedFromJob(job('1'))).toBeUndefined();
    expect(appliedFromJob(job('1', { status: 'applied', appliedAt: now - DAY, appliedVia: 'sobot' }))).toMatchObject({ at: now - DAY, via: 'sobot', by: 'bot', confirmedAt: now - DAY });
    expect(appliedFromJob(job('1', { status: 'applied', appliedAt: now - DAY }))).toMatchObject({ via: 'manual', by: 'person' });
    expect(appliedFromJob(job('1', { status: 'applied', appliedAt: now - DAY, appliedVia: 'jobright', appliedEarlier: true }))).toMatchObject({ earlier: true });
    const pressed = appliedFromJob(job('1', { status: 'needs_review', statusAt: now - HOUR, error: 'Submit was clicked but no confirmation appeared. Check manually; do not re-apply blindly.' }));
    expect(pressed).toMatchObject({ at: now - HOUR, by: 'bot' });
    expect(pressed?.confirmedAt).toBeUndefined();
    // Stopped before any press: nothing went out.
    expect(appliedFromJob(job('1', { status: 'needs_review', error: 'A required question has no answer' }))).toBeUndefined();
  });
});

describe('may Submit be pressed', () => {
  it('lets Sobot press once per opening and not past the day\'s limit', () => {
    expect(maySubmit({ by: 'bot', today: 3, cap: 40 })).toBeUndefined();
    expect(maySubmit({ by: 'bot', sent: { at: now }, today: 3, cap: 40 })).toMatch(/already pressed.*does not press it twice/);
    expect(maySubmit({ by: 'bot', today: 40, cap: 40 })).toMatch(/limit of 40/);
  });

  it('never refuses the person', () => {
    expect(maySubmit({ by: 'person', sent: { at: now }, today: 99, cap: 40 })).toBeUndefined();
  });
});

describe('autopilot and the ledger', () => {
  const s: Settings = { ...DEFAULT_SETTINGS, target: 'fullstack', applyPerCompanyDays: 30 };
  const yes = { kind: 'yes' as const, why: '' };
  const good = (id: string, over: Partial<Job> = {}) => job(id, { score: 90, ...over });

  it('never queues an opening Submit was pressed for, even on a brand-new row', () => {
    const led = ledgerOf([press(good('1'))]);
    const again = good('77', { id: 'greenhouse:acme:77' });
    expect(autoApply(again, yes, s, now)).toBe(true);
    expect(autoApply(again, yes, s, now, led)).toBe(false);
    expect(whyNotAuto(again, yes, s, now, led)).toBe(sentNote({ at: now - HOUR }));
  });

  it('leaves a second job at a company alone for the days set, and takes it when the rule is off', () => {
    const led = ledgerOf([press(good('1'), now - 3 * DAY)]);
    const other = good('2', { title: 'Data Engineer' });
    expect(whyNotAuto(other, yes, s, now, led)).toBe(firmNote({ at: now - 3 * DAY, company: 'Acme' }, 30));
    expect(autoApply(other, yes, { ...s, applyPerCompanyDays: 0 }, now, led)).toBe(true);
    expect(autoApply(other, yes, s, now + 40 * DAY, led)).toBe(true);
  });

  it('spends no fit score on a job the ledger rules out', () => {
    const led = ledgerOf([press(job('1'))]);
    const remote = { location: 'Remote, United States', remote: true, description: 'x' };
    const a = job('2', { ...remote, title: 'Senior Full Stack Engineer', postedAt: now });
    const b = job('3', { ...remote, company: 'Globex', postedAt: now - HOUR });
    // Both pass the rules; only the one at another company would be queued once scored, so it goes first.
    expect(scoreOrder([a, b], s, now, led)[0].id).toBe(b.id);
    expect(scoreOrder([a, b], s, now)[0].id).toBe(a.id);
  });

  it('queues one job per company at a time', () => {
    const a = good('1');
    const b = good('2', { title: 'Data Engineer' });
    const c = good('3', { company: 'Globex' });
    expect(onePerFirm([a, b, c], [a, b, c], 30).map((j) => j.id)).toEqual([a.id, c.id]);
    // One already waits in the queue: nothing more for that company.
    const queued = good('9', { title: 'Platform Engineer', status: 'queued' });
    expect(onePerFirm([a, c], [a, c, queued], 30).map((j) => j.id)).toEqual([c.id]);
    expect(onePerFirm([a, b, c], [a, b, c], 0)).toHaveLength(3);
  });

  it('does not let Jobright\'s button be pressed for an opening that had a press', () => {
    expect(mayPress(undefined, undefined)).toBe(true);
    expect(mayPress(undefined, undefined, press(job('1')))).toBe(false);
    expect(mayPress({ status: 'new' }, undefined, press(job('1')))).toBe(false);
  });
});
