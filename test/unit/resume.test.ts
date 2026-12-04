// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { guardResume, numbersBacked } from '../../src/shared/resume';
import { renderResumePdf } from '../../src/shared/resumePdf';
import { money, salaryAsk } from '../../src/shared/salary';
import { EMPTY_PROFILE, hasResume, profileCompleteness, profileGaps } from '../../src/shared/settings';
import type { Profile } from '../../src/shared/types';

describe('salary', () => {
  const me = { salaryFloor: '140000', salaryTarget: '170k', salaryCurrency: 'USD', seniority: 'Senior' };
  const job = { salaryMin: 0, salaryMax: 0, salaryCurrency: '', companyStage: '', level: 'Senior' };
  it('reads money however it is typed', () => {
    expect([money('$150,000'), money('150k'), money('1.2m'), money(''), money(90000)]).toEqual([150000, 150000, 1200000, 0, 90000]);
  });
  it('asks inside a posted range, at or above target, never over the top of the range', () => {
    expect(salaryAsk(me, { ...job, salaryMin: 150000, salaryMax: 200000 }).ask).toBe(183000);
    expect(salaryAsk(me, { ...job, salaryMin: 120000, salaryMax: 160000 }).ask).toBe(160000);
    expect(salaryAsk({ ...me, salaryTarget: '260000' }, { ...job, salaryMin: 150000, salaryMax: 200000 }).ask).toBe(200000);
  });
  it('never goes below the floor and says so', () => {
    const r = salaryAsk(me, { ...job, salaryMin: 90000, salaryMax: 120000 });
    expect(r.ask).toBe(140000);
    expect(r.reason).toMatch(/below your floor/);
    expect(salaryAsk({ ...me, salaryTarget: '141000' }, { ...job, companyStage: 'Seed' }).ask).toBe(140000);
  });
  it('adjusts the target for company stage and level when no range is posted', () => {
    expect(salaryAsk(me, job).ask).toBe(170000);
    expect(salaryAsk(me, { ...job, companyStage: 'Seed' }).ask).toBe(162000);
    expect(salaryAsk(me, { ...job, companyStage: 'Public' }).ask).toBe(179000);
    expect(salaryAsk(me, { ...job, level: 'Staff' }).ask).toBe(184000);
    expect(salaryAsk(me, { ...job, salaryMax: 90000, salaryCurrency: 'EUR' }).ask).toBe(170000);
    expect(salaryAsk({ ...me, salaryFloor: '', salaryTarget: '' }, job).ask).toBe(0);
  });
});

describe('tailored resume', () => {
  const person: Profile = {
    ...EMPTY_PROFILE, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '+1 555 0100', city: 'Austin', state: 'TX', headline: 'Backend Engineer', summary: 'Backend engineer with 8 years in payments.',
    skills: 'Languages: Go, TypeScript\nData: PostgreSQL, Redis',
    work: [
      { id: 'r1', company: 'Acme', title: 'Senior Engineer', location: 'Remote', start: 'Mar 2021', end: '', tech: 'Go, Kafka', bullets: 'Cut payment latency by 40% by moving settlement to Kafka streams\nLed a team of 5 engineers', extra: 'Ran the on-call rotation for 12 services' },
      { id: 'r2', company: 'Beta', title: 'Engineer', location: 'Austin', start: '2017', end: 'Feb 2021', tech: 'TypeScript', bullets: 'Built the billing API in TypeScript', extra: '' },
    ],
    projects: [{ name: 'ledgerd', url: 'https://github.com/x/ledgerd', description: 'Double-entry ledger in Go', tech: 'Go' }],
    education: [{ school: 'UT Austin', degree: 'BSc', field: 'Computer Science', startYear: '2012', endYear: '2016' }],
  };
  it('keeps only what the profile backs up', () => {
    const out = guardResume(
      {
        headline: 'Senior Backend Engineer',
        summary: 'Backend engineer with 8 years in payments and streaming.',
        skills: [{ group: 'Languages', items: ['Go', 'Rust', 'TypeScript'] }, { group: 'Infra', items: ['Kubernetes', 'Kafka'] }, { group: 'Made up', items: ['Haskell'] }],
        roles: [
          { roleId: 'r1', bullets: ['Reduced payment latency by 40% by moving settlement onto Kafka streams', 'Grew revenue by 300% through a new pricing engine', '— Ran the on-call rotation covering 12 services'] },
          { roleId: 'ghost', bullets: ['Invented a role that does not exist at all'] },
        ],
        projects: [{ name: 'ledgerd', bullets: ['Wrote a double-entry ledger in Go'] }, { name: 'fake-project', bullets: ['Never happened but sounds good'] }],
        gaps: ['Kubernetes'],
      },
      person,
    );
    expect(out.skills).toEqual([{ group: 'Languages', items: ['Go', 'TypeScript'] }, { group: 'Infra', items: ['Kafka'] }]);
    expect(out.roles.map((r) => r.roleId)).toEqual(['r1', 'r2']);
    expect(out.roles[0].bullets).toEqual(['Reduced payment latency by 40% by moving settlement onto Kafka streams', 'Ran the on-call rotation covering 12 services']);
    // A role the model skipped keeps its own bullets: no gap in the work history.
    expect(out.roles[1].bullets).toEqual(['Built the billing API in TypeScript']);
    expect(out.projects.map((x) => x.name)).toEqual(['ledgerd']);
    expect(out.headline).toBe('Senior Backend Engineer');
    expect(guardResume({ summary: 'Engineer with 15 years of experience.' }, person).summary).toBe(person.summary);
    expect(guardResume(undefined, person)).toMatchObject({ headline: 'Backend Engineer', roles: [{ roleId: 'r1' }, { roleId: 'r2' }] });
    expect(numbersBacked('saved 40% and $1,200', 'saved 40 percent, 1200 dollars')).toBe(true);
    expect(numbersBacked('saved 41%', 'saved 40%')).toBe(false);
  });
  it('renders a real-text PDF that stays within two pages', async () => {
    const one = await renderResumePdf(person, guardResume(undefined, person));
    expect(one.pages).toBe(1);
    expect(new TextDecoder('latin1').decode(one.bytes.slice(0, 5))).toBe('%PDF-');
    const long = 'Rebuilt the “settlement” pipeline — moving it to streams, which cut latency and removed a nightly batch job that had failed weekly ✓';
    const big: Profile = { ...person, work: Array.from({ length: 9 }, (_, i) => ({ ...person.work[0], id: `w${i}`, company: `Company ${i}`, bullets: Array(6).fill(long).join('\n') })) };
    const two = await renderResumePdf(big, guardResume(undefined, big));
    expect(two.pages).toBe(2);
  });
  it('knows what a profile is missing', () => {
    expect(profileGaps(EMPTY_PROFILE)).toHaveLength(12);
    expect(profileCompleteness(EMPTY_PROFILE)).toBe(0);
    expect(profileGaps(person)).toEqual(['Location', 'Work authorization answers', 'Salary floor and target', 'LinkedIn', 'Target roles']);
    expect(hasResume(person) && !hasResume(EMPTY_PROFILE)).toBe(true);
  });
});
